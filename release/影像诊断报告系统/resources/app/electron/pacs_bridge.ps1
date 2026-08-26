# PACS 交互助手：框选配置 / 提取 / 推送
# 用法：powershell -ExecutionPolicy Bypass -File pacs_bridge.ps1 -Action <pick|fetch|push> [-PayloadPath <push.json>]
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('pick', 'fetch', 'push')]
    [string]$Action,
    [string]$PayloadPath
)
$ErrorActionPreference = 'Stop'

# 强制控制台输出使用 UTF-8：Windows PowerShell 5.1 默认按系统 ANSI 代码页（如中文系统的 936/GBK）
# 编码控制台输出流，而 Electron 的 child_process 用 setEncoding('utf8') 解码，
# 两者不一致会导致中文消息（尤其是未捕获异常信息）在 Electron 端显示为乱码。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# C# 类型：Win32 句柄读写 + 屏幕框选
$cs = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class PacsBridgeWin {
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")] public static extern int SendMsgI(IntPtr hWnd, uint Msg, int wParam, int lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")] public static extern int SendMsgS(IntPtr hWnd, uint Msg, int wParam, StringBuilder lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")] public static extern int SendMsgStr(IntPtr hWnd, uint Msg, int wParam, [MarshalAs(UnmanagedType.LPWStr)] string lParam);
    [DllImport("user32.dll")] public static extern bool InvalidateRect(IntPtr hWnd, IntPtr lpRect, bool bErase);
    [DllImport("user32.dll")] public static extern bool UpdateWindow(IntPtr hWnd);

    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    public class EditInfo { public IntPtr HW; public int Left; public int Top; public int Right; public int Bottom; public int Area; }

    static HashSet<string> _editExact = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "edit", "richedit20a", "richedit20w", "richedit50w" };
    static bool IsEditClass(string c) {
        string x = c.ToLower();
        return _editExact.Contains(x) || x.Contains("edit");
    }

    public static List<EditInfo> CollectEdits(int rLeft, int rTop, int rRight, int rBottom) {
        var edits = new List<EditInfo>();
        var seen = new HashSet<IntPtr>();
        var tops = new List<IntPtr>();
        EnumWindowsProc topProc = (h, p) => {
            if (IsWindowVisible(h)) {
                RECT r; if (GetWindowRect(h, out r)) {
                    if (r.Right > rLeft && r.Left < rRight && r.Bottom > rTop && r.Top < rBottom) tops.Add(h);
                }
            }
            return true;
        };
        EnumWindows(topProc, IntPtr.Zero);
        GC.KeepAlive(topProc);
        foreach (var th in tops) {
            var all = new List<IntPtr>();
            var q = new List<IntPtr> { th };
            while (q.Count > 0) {
                var ph = q[0]; q.RemoveAt(0);
                EnumWindowsProc childProc = (h, p) => { if (h != IntPtr.Zero && !seen.Contains(h)) { seen.Add(h); all.Add(h); q.Add(h); } return true; };
                try { EnumChildWindows(ph, childProc, IntPtr.Zero); } catch { }
                GC.KeepAlive(childProc);
                if (all.Count > 5000) break;
            }
            foreach (var h in all) {
                if (!IsWindowVisible(h)) continue;
                var sb = new StringBuilder(256);
                if (GetClassNameW(h, sb, 256) == 0) continue;
                if (!IsEditClass(sb.ToString())) continue;
                RECT r; if (!GetWindowRect(h, out r)) continue;
                if (r.Right <= rLeft || r.Left >= rRight || r.Bottom <= rTop || r.Top >= rBottom) continue;
                edits.Add(new EditInfo { HW = h, Left = r.Left, Top = r.Top, Right = r.Right, Bottom = r.Bottom, Area = (r.Right - r.Left) * (r.Bottom - r.Top) });
            }
        }
        return edits;
    }

    public static List<EditInfo> CollectAllEdits(int rLeft, int rTop, int rRight, int rBottom) {
        return CollectEdits(rLeft, rTop, rRight, rBottom);
    }

    public static EditInfo FindLargestInList(List<EditInfo> edits, int rLeft, int rTop, int rRight, int rBottom) {
        EditInfo best = null;
        foreach (var e in edits) {
            if (e.Right <= rLeft || e.Left >= rRight || e.Bottom <= rTop || e.Top >= rBottom) continue;
            if (best == null || e.Area > best.Area) best = e;
        }
        return best;
    }

    public static EditInfo FindLargestInRect(int rLeft, int rTop, int rRight, int rBottom) {
        var all = CollectAllEdits(rLeft, rTop, rRight, rBottom);
        return FindLargestInList(all, rLeft, rTop, rRight, rBottom);
    }

    public static string GetEditText(IntPtr h) {
        if (!IsWindow(h)) return null;
        int len = SendMsgI(h, 0x000E, 0, 0);
        if (len < 0) return null;
        if (len == 0) return "";
        var sb = new StringBuilder(len + 1);
        int got = SendMsgS(h, 0x000D, len + 1, sb);
        if (got <= 0) return null;
        return sb.ToString();
    }

    public static bool SetEditText(IntPtr h, string text) {
        if (!IsWindow(h)) return false;
        string t = text.Replace("\r\n", "\n").Replace("\n", "\r\n");
        int r = SendMsgStr(h, 0x000C, 0, t);
        InvalidateRect(h, IntPtr.Zero, true);
        UpdateWindow(h);
        return r == 1;
    }
}

public class ScreenPicker : Form {
    private Point start = Point.Empty, end = Point.Empty;
    private bool selecting = false;
    private bool dragging = false;
    private int step = 0;
    private readonly string[] hints;
    private readonly Brush hintBg;
    private readonly Brush hintFg;
    private readonly Font hintFont;

    private const int MinSize = 20;
    private const int HandleSize = 10;

    private enum DragMode { None, New, Move, Resize }
    private enum Hit { None, Move, TL, TR, BL, BR, T, R, B, L }

    private DragMode dragMode = DragMode.None;
    private int resizeHandle = -1;
    private Point dragStart = Point.Empty;
    private Rectangle dragRect = Rectangle.Empty;

    public Rectangle[] Rects = new Rectangle[2];
    public bool Cancelled = false;

    public ScreenPicker() {
        FormBorderStyle = FormBorderStyle.None;
        WindowState = FormWindowState.Normal;
        TopMost = true;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        Bounds = SystemInformation.VirtualScreen;
        BackColor = Color.Black;
        Opacity = 0.45;
        Cursor = Cursors.Cross;
        DoubleBuffered = true;
        KeyPreview = true;
        hintFont = new Font("Microsoft YaHei", 14, FontStyle.Bold);
        hintBg = new SolidBrush(Color.FromArgb(180, 0, 0, 0));
        hintFg = new SolidBrush(Color.White);
        hints = new string[] {
            "① 框选【影像所见/描述】编辑框，可拖拽移动、拽边角调大小，Enter 确认",
            "② 框选【诊断意见】编辑框，可拖拽移动、拽边角调大小，Enter 确认"
        };
    }

    protected override void OnLoad(EventArgs e) {
        base.OnLoad(e);
        Bounds = SystemInformation.VirtualScreen;
        BringToFront();
        Activate();
    }

    private Hit HitTest(Point p) {
        Rectangle r = Rects[step];
        if (r.IsEmpty) return Hit.None;
        int hs = HandleSize;
        bool left = Math.Abs(p.X - r.Left) <= hs;
        bool right = Math.Abs(p.X - r.Right) <= hs;
        bool top = Math.Abs(p.Y - r.Top) <= hs;
        bool bottom = Math.Abs(p.Y - r.Bottom) <= hs;
        if (left && top) return Hit.TL;
        if (right && top) return Hit.TR;
        if (left && bottom) return Hit.BL;
        if (right && bottom) return Hit.BR;
        if (top) return Hit.T;
        if (bottom) return Hit.B;
        if (left) return Hit.L;
        if (right) return Hit.R;
        if (r.Contains(p)) return Hit.Move;
        return Hit.None;
    }

    private void ApplyDrag(Point p) {
        if (dragMode == DragMode.Move) {
            int x = dragRect.X + (p.X - dragStart.X);
            int y = dragRect.Y + (p.Y - dragStart.Y);
            Rects[step] = new Rectangle(x, y, dragRect.Width, dragRect.Height);
        } else if (dragMode == DragMode.Resize) {
            int l = dragRect.Left, t = dragRect.Top, r = dragRect.Right, b = dragRect.Bottom;
            if (resizeHandle == (int)Hit.TL || resizeHandle == (int)Hit.L || resizeHandle == (int)Hit.BL)
                l = Math.Min(p.X, r - MinSize);
            if (resizeHandle == (int)Hit.TL || resizeHandle == (int)Hit.T || resizeHandle == (int)Hit.TR)
                t = Math.Min(p.Y, b - MinSize);
            if (resizeHandle == (int)Hit.TR || resizeHandle == (int)Hit.R || resizeHandle == (int)Hit.BR)
                r = Math.Max(p.X, l + MinSize);
            if (resizeHandle == (int)Hit.BL || resizeHandle == (int)Hit.B || resizeHandle == (int)Hit.BR)
                b = Math.Max(p.Y, t + MinSize);
            Rects[step] = Rectangle.FromLTRB(l, t, r, b);
        }
    }

    private void DrawHandles(Graphics g, Rectangle r) {
        int hs = HandleSize;
        int h2 = hs / 2;
        using (var b = new SolidBrush(Color.Yellow)) {
            // corners
            g.FillRectangle(b, r.Left - h2, r.Top - h2, hs, hs);
            g.FillRectangle(b, r.Right - h2, r.Top - h2, hs, hs);
            g.FillRectangle(b, r.Left - h2, r.Bottom - h2, hs, hs);
            g.FillRectangle(b, r.Right - h2, r.Bottom - h2, hs, hs);
            // edges
            g.FillRectangle(b, r.Left + r.Width / 2 - h2, r.Top - h2, hs, hs);
            g.FillRectangle(b, r.Left + r.Width / 2 - h2, r.Bottom - h2, hs, hs);
            g.FillRectangle(b, r.Left - h2, r.Top + r.Height / 2 - h2, hs, hs);
            g.FillRectangle(b, r.Right - h2, r.Top + r.Height / 2 - h2, hs, hs);
        }
        using (var p = new Pen(Color.Yellow, 2)) { g.DrawRectangle(p, r); }
    }

    protected override void OnMouseDown(MouseEventArgs e) {
        if (e.Button != MouseButtons.Left) { base.OnMouseDown(e); return; }
        var hit = HitTest(e.Location);
        if (hit != Hit.None) {
            dragging = true;
            selecting = false;
            dragStart = e.Location;
            dragRect = Rects[step];
            if (hit == Hit.Move) dragMode = DragMode.Move;
            else { dragMode = DragMode.Resize; resizeHandle = (int)hit; }
        } else {
            selecting = true;
            dragging = false;
            dragMode = DragMode.New;
            start = e.Location;
            end = start;
        }
        base.OnMouseDown(e);
    }

    protected override void OnMouseMove(MouseEventArgs e) {
        if (selecting) {
            end = e.Location;
            Invalidate();
        } else if (dragging) {
            ApplyDrag(e.Location);
            Invalidate();
        } else if (!Rects[step].IsEmpty) {
            var hit = HitTest(e.Location);
            if (hit == Hit.None || hit == Hit.Move) Cursor = Cursors.Cross;
            else if (hit == Hit.T || hit == Hit.B) Cursor = Cursors.SizeNS;
            else if (hit == Hit.L || hit == Hit.R) Cursor = Cursors.SizeWE;
            else if (hit == Hit.TL || hit == Hit.BR) Cursor = Cursors.SizeNWSE;
            else if (hit == Hit.TR || hit == Hit.BL) Cursor = Cursors.SizeNESW;
        }
        base.OnMouseMove(e);
    }

    protected override void OnMouseUp(MouseEventArgs e) {
        if (e.Button != MouseButtons.Left) return;
        if (selecting) {
            selecting = false;
            end = e.Location;
            int x0 = Math.Min(start.X, end.X), y0 = Math.Min(start.Y, end.Y);
            int w = Math.Abs(start.X - end.X), h = Math.Abs(start.Y - end.Y);
            if (w < MinSize || h < MinSize) { MessageBox.Show("框选区域太小，请重新框选（仅框编辑框本身）", "提示"); }
            else { Rects[step] = new Rectangle(x0, y0, w, h); }
        } else if (dragging) {
            dragging = false;
            ApplyDrag(e.Location);
            dragMode = DragMode.None;
            resizeHandle = -1;
        }
        Cursor = Cursors.Cross;
        Invalidate();
    }

    protected override void OnKeyDown(KeyEventArgs e) {
        if (e.KeyCode == Keys.Enter) {
            if (Rects[step].IsEmpty) return;
            step++;
            if (step >= Rects.Length) { Close(); }
            else { e.Handled = true; Invalidate(); }
            return;
        }
        if (e.KeyCode == Keys.Escape) {
            Cancelled = true;
            Close();
            return;
        }
        base.OnKeyDown(e);
    }

    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        var g = e.Graphics;
        for (int i = 0; i < Rects.Length; i++) if (!Rects[i].IsEmpty) {
            Color c = (i == step) ? Color.Yellow : Color.Lime;
            using (var b = new SolidBrush(Color.FromArgb(120, c))) g.FillRectangle(b, Rects[i]);
            using (var p = new Pen(c, 2)) g.DrawRectangle(p, Rects[i]);
        }
        if (selecting) {
            int x0 = Math.Min(start.X, end.X), y0 = Math.Min(start.Y, end.Y);
            int w = Math.Abs(start.X - end.X), h = Math.Abs(start.Y - end.Y);
            var r = new Rectangle(x0, y0, w, h);
            using (var b = new SolidBrush(Color.FromArgb(120, Color.Cyan))) g.FillRectangle(b, r);
            using (var p = new Pen(Color.Cyan, 2)) g.DrawRectangle(p, r);
        }
        if (!Rects[step].IsEmpty && !selecting && !dragging) {
            DrawHandles(g, Rects[step]);
        }
        if (step < Rects.Length) {
            string t = hints[step];
            var sz = g.MeasureString(t, hintFont);
            g.FillRectangle(hintBg, 20, 20, sz.Width + 20, sz.Height + 20);
            g.DrawString(t, hintFont, hintFg, 30, 30);
        }
    }
}
'@

Add-Type -TypeDefinition $cs -ReferencedAssemblies @('System.Windows.Forms', 'System.Drawing') -ErrorAction Stop

# 配置路径
function Get-ConfigDir {
    $d = Join-Path $env:APPDATA 'RadiologyReportSystem'
    if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
    return $d
}
$CONFIG_PATH = Join-Path (Get-ConfigDir) 'pacs_config.json'

function To-Hashtable($obj) {
    if (-not $obj) { return @{} }
    $ht = @{}
    $obj.PSObject.Properties | ForEach-Object { $ht[$_.Name] = $_.Value }
    return $ht
}
function Load-Config {
    if (Test-Path $CONFIG_PATH) {
        try { return To-Hashtable (Get-Content $CONFIG_PATH -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { }
    }
    return @{}
}
function Save-Config($cfg) {
    $cfg | ConvertTo-Json -Depth 5 | Set-Content $CONFIG_PATH -Encoding UTF8
}
function Out-Json($obj) {
    Write-Output ($obj | ConvertTo-Json -Depth 5 -Compress)
}

# 与 Python pacs_bridge.py 命名对应的 C# 方法封装
function Get-Edit-Text($hwnd) { return [PacsBridgeWin]::GetEditText($hwnd) }
function Set-Edit-Text($hwnd, $text) { return [PacsBridgeWin]::SetEditText($hwnd, $text) }
function Test-Hwnd-Valid($hwnd) { return [PacsBridgeWin]::IsWindow($hwnd) }

function Pick-Rectangles {
    $picker = New-Object ScreenPicker
    [System.Windows.Forms.Application]::Run($picker)
    # 鼠标坐标是客户区坐标，需换算成屏幕坐标才能与 GetWindowRect 的结果比较。
    # 注意：Application.Run 结束时表单已 Close/Dispose，不能再调用 $picker.PointToScreen()
    # (会抛 ObjectDisposedException)。表单 Bounds 恒等于 VirtualScreen，客户区原点
    # 即等于 VirtualScreen 的左上角，用静态属性代替即可，无需访问已释放的窗口。
    $origin = [System.Windows.Forms.SystemInformation]::VirtualScreen.Location
    for ($i = 0; $i -lt $picker.Rects.Length; $i++) {
        $r = $picker.Rects[$i]
        if ($null -ne $r -and -not $r.IsEmpty) {
            $picker.Rects[$i] = [System.Drawing.Rectangle]::FromLTRB(
                $r.Left + $origin.X, $r.Top + $origin.Y,
                $r.Right + $origin.X, $r.Bottom + $origin.Y)
        }
    }
    return $picker
}

function Rect-Is-Valid($r) {
    if (-not $r -or ($r -isnot [array] -and $r -isnot [System.Collections.ArrayList])) { return $false }
    if ($r.Count -ne 4) { return $false }
    foreach ($v in $r) {
        if ($v -isnot [int] -and $v -isnot [long] -and $v -isnot [double] -and $v -isnot [single]) { return $false }
    }
    return $true
}

function Get-Bounding-Box-From-Rects($rects) {
    $valid = @()
    foreach ($r in $rects) { if (Rect-Is-Valid $r) { $valid += ,$r } }
    if ($valid.Count -eq 0) { return $null }
    $left = ($valid | ForEach-Object { $_[0] } | Measure-Object -Minimum).Minimum
    $top = ($valid | ForEach-Object { $_[1] } | Measure-Object -Minimum).Minimum
    $right = ($valid | ForEach-Object { $_[2] } | Measure-Object -Maximum).Maximum
    $bottom = ($valid | ForEach-Object { $_[3] } | Measure-Object -Maximum).Maximum
    return @{ Left = $left; Top = $top; Right = $right; Bottom = $bottom }
}

# 仿照 Python pacs_bridge.refresh_hwnds_from_config：
# 用保存的小矩形一次全枚举，按角色矩形取面积最大编辑框
function Refresh-Hwnds-From-Config($cfg, [bool]$save = $true) {
    $roles = @('finding', 'opinion', 'exam')
    $rects = @{}
    foreach ($role in $roles) {
        $r = $cfg["$($role)_rect"]
        $rects[$role] = if (Rect-Is-Valid $r) { $r } else { $null }
    }
    if (-not $rects['finding'] -or -not $rects['opinion']) {
        return @{ exam = [IntPtr]::Zero; finding = [IntPtr]::Zero; opinion = [IntPtr]::Zero }
    }

    $bbox = Get-Bounding-Box-From-Rects $rects.Values
    if (-not $bbox) {
        return @{ exam = [IntPtr]::Zero; finding = [IntPtr]::Zero; opinion = [IntPtr]::Zero }
    }
    $all = [PacsBridgeWin]::CollectAllEdits($bbox.Left, $bbox.Top, $bbox.Right, $bbox.Bottom)

    $out = @{ exam = [IntPtr]::Zero; finding = [IntPtr]::Zero; opinion = [IntPtr]::Zero }
    foreach ($role in $roles) {
        $r = $rects[$role]
        if (-not $r) { continue }
        $e = [PacsBridgeWin]::FindLargestInList($all, [int]$r[0], [int]$r[1], [int]$r[2], [int]$r[3])
        if ($null -ne $e) {
            $out[$role] = $e.HW
            $cfg["$($role)_hwnd"] = $e.HW.ToInt64()
        }
    }

    if ($out['finding'] -eq [IntPtr]::Zero -or $out['opinion'] -eq [IntPtr]::Zero) {
        return @{ exam = [IntPtr]::Zero; finding = [IntPtr]::Zero; opinion = [IntPtr]::Zero }
    }
    if ($out['finding'] -eq $out['opinion']) {
        return @{ exam = [IntPtr]::Zero; finding = [IntPtr]::Zero; opinion = [IntPtr]::Zero }
    }

    if ($save) { Save-Config $cfg }
    return $out
}

# 仿照 Python pacs_bridge：从屏幕矩形生成基础配置（句柄由 Refresh-Hwnds-From-Config 统一刷新）
function Config-From-Rects($rects) {
    $cfg = @{}
    $roles = @('finding', 'opinion')
    for ($i = 0; $i -lt $rects.Count -and $i -lt $roles.Count; $i++) {
        $r = $rects[$i]
        if ($null -ne $r -and -not $r.IsEmpty) {
            $cfg["$($roles[$i])_rect"] = @($r.Left, $r.Top, $r.Right, $r.Bottom)
        }
    }
    return $cfg
}

# 仿照 Python pacs_bridge.push_direct
function Push-Direct($finding_hwnd, $opinion_hwnd, $report_text, $diag_text) {
    if (-not (Test-Hwnd-Valid $finding_hwnd) -or -not (Test-Hwnd-Valid $opinion_hwnd)) {
        return @{ success = $false; method = 'direct'; message = 'PACS 编辑框句柄已失效，请重新框选。' }
    }
    $ok1 = Set-Edit-Text $finding_hwnd $report_text
    $ok2 = Set-Edit-Text $opinion_hwnd $diag_text
    if ($ok1 -and $ok2) {
        return @{ success = $true; method = 'direct'; message = '已推送到 PACS（影像所见 + 诊断意见）' }
    }
    return @{ success = $false; method = 'direct'; message = "推送失败（编辑框不支持直接写入）。`n请使用软件复制按钮手动粘贴。" }
}

# 仿照 Python pacs_bridge.fetch_direct
function Fetch-Direct($exam_hwnd, $finding_hwnd, $opinion_hwnd) {
    if (-not (Test-Hwnd-Valid $finding_hwnd) -or -not (Test-Hwnd-Valid $opinion_hwnd)) {
        return @{ success = $false; message = 'PACS 编辑框句柄已失效，请重新框选。'; exam_text = ''; report_text = ''; diag_text = '' }
    }
    $exam_text = if (Test-Hwnd-Valid $exam_hwnd) { Get-Edit-Text $exam_hwnd } else { '' }
    $report_text = Get-Edit-Text $finding_hwnd
    $diag_text = Get-Edit-Text $opinion_hwnd
    if ($null -ne $report_text -and $null -ne $diag_text) {
        Set-Edit-Text $finding_hwnd '' | Out-Null
        Set-Edit-Text $opinion_hwnd '' | Out-Null
        return @{ success = $true; message = '已从 PACS 剪切（影像所见 + 诊断意见）'; exam_text = ($exam_text -or ''); report_text = $report_text; diag_text = $diag_text }
    }
    return @{ success = $false; message = "编辑框不支持直接读取。`n请手动复制粘贴。"; exam_text = ''; report_text = ''; diag_text = '' }
}

try {
switch ($Action) {
    'pick' {
        $picker = Pick-Rectangles
        if ($picker.Cancelled) {
            Out-Json @{ success = $false; message = '框选已取消' }
            return
        }
        $cfg = Config-From-Rects $picker.Rects
        $h = Refresh-Hwnds-From-Config $cfg -save:$false
        if ($h.finding -eq [IntPtr]::Zero -or $h.opinion -eq [IntPtr]::Zero) {
            Out-Json @{ success = $false; message = '未在框选区域内找到【影像所见】或【诊断意见】编辑框' }
            return
        }
        if ($h.finding -eq $h.opinion) {
            Out-Json @{ success = $false; message = '【影像所见】和【诊断意见】不能是同一个编辑框，请重新框选' }
            return
        }
        Save-Config $cfg
        $ft = Get-Edit-Text $h.finding
        $ot = Get-Edit-Text $h.opinion
        Out-Json @{ success = $true; message = '框选成功'; finding_text = $ft; opinion_text = $ot; config = $cfg }
    }
    'fetch' {
        $cfg = Load-Config
        $h = Refresh-Hwnds-From-Config $cfg
        if ($h.finding -eq [IntPtr]::Zero -or $h.opinion -eq [IntPtr]::Zero) {
            Out-Json @{ success = $false; message = 'PACS 编辑框句柄已失效，请重新框选。' }
            return
        }
        $r = Fetch-Direct $h.exam $h.finding $h.opinion
        if ($r.success) {
            Out-Json @{ success = $true; message = $r.message; describe = $r.report_text; diagnose = $r.diag_text; exam = $r.exam_text }
        } else {
            Out-Json $r
        }
    }
    'push' {
        if (-not $PayloadPath -or -not (Test-Path $PayloadPath)) { throw '缺少 PayloadPath' }
        $payload = Get-Content $PayloadPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $cfg = Load-Config
        $h = Refresh-Hwnds-From-Config $cfg
        if ($h.finding -eq [IntPtr]::Zero -or $h.opinion -eq [IntPtr]::Zero) {
            Out-Json @{ success = $false; message = 'PACS 编辑框句柄已失效，请重新框选。' }
            return
        }
        $r = Push-Direct $h.finding $h.opinion $payload.describe $payload.diagnose
        Out-Json $r
    }
}
} catch {
    Out-Json @{ success = $false; message = ('脚本异常：' + $_.Exception.Message) }
}
