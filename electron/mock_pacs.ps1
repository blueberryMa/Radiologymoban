# 本地测试用的模拟 PACS 窗口
# 用途：不依赖真实东软 PACS 软件，本地验证 pacs_bridge.ps1 的框选 / 提取 / 推送流程。
# 原理：下面两个多行文本框的底层 Win32 窗口类名同样是 "Edit"（标准 Windows 编辑控件），
# 与真实 PACS 软件里的编辑框完全同类，因此可以直接用同一套 Win32 API 读写文字。
# 用法：powershell -ExecutionPolicy Bypass -File mock_pacs.ps1

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = "模拟 PACS 测试窗口（本地测试用）"
$form.Size = New-Object System.Drawing.Size(700, 600)
$form.StartPosition = "CenterScreen"
$form.Font = New-Object System.Drawing.Font("Microsoft YaHei", 10)

$lbl1 = New-Object System.Windows.Forms.Label
$lbl1.Text = "影像所见 / 检查描述："
$lbl1.Location = New-Object System.Drawing.Point(15, 15)
$lbl1.AutoSize = $true
$form.Controls.Add($lbl1)

$txtFinding = New-Object System.Windows.Forms.TextBox
$txtFinding.Multiline = $true
$txtFinding.ScrollBars = "Vertical"
$txtFinding.Location = New-Object System.Drawing.Point(15, 40)
$txtFinding.Size = New-Object System.Drawing.Size(650, 220)
$txtFinding.Text = '（此处模拟东软 PACS 的"影像所见"编辑框，可在此手动输入文字用于测试提取功能）'
$form.Controls.Add($txtFinding)

$lbl2 = New-Object System.Windows.Forms.Label
$lbl2.Text = "诊断意见："
$lbl2.Location = New-Object System.Drawing.Point(15, 275)
$lbl2.AutoSize = $true
$form.Controls.Add($lbl2)

$txtOpinion = New-Object System.Windows.Forms.TextBox
$txtOpinion.Multiline = $true
$txtOpinion.ScrollBars = "Vertical"
$txtOpinion.Location = New-Object System.Drawing.Point(15, 300)
$txtOpinion.Size = New-Object System.Drawing.Size(650, 220)
$txtOpinion.Text = '（此处模拟东软 PACS 的"诊断意见"编辑框，可在此手动输入文字用于测试提取功能）'
$form.Controls.Add($txtOpinion)

$lblHint = New-Object System.Windows.Forms.Label
$lblHint.Text = '测试步骤：1) 在应用里点"框选"，依次框选上面两个编辑框并 Enter 确认  2) 点"提取"把文字拉到应用里  3) 在应用里编辑后点"推送"，看文字是否正确写回下面两个框'
$lblHint.Location = New-Object System.Drawing.Point(15, 530)
$lblHint.Size = New-Object System.Drawing.Size(650, 40)
$lblHint.ForeColor = [System.Drawing.Color]::DarkBlue
$form.Controls.Add($lblHint)

[System.Windows.Forms.Application]::Run($form)
