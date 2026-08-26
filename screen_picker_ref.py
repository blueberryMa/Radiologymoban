"""屏幕框选工具：全屏半透明遮罩 + 拖拽框选 PACS 编辑区

识别策略（各框独立，零猜测）：
  三框分步框选 → 每个矩形内枚举编辑框 → 取面积最大者 → WM_GETTEXT 读文字
  检查部位框内无编辑框时 → OCR 识别静态标签文字兜底
  CT/MRI 模态从三框合并文字中自动检测
"""
import asyncio
import ctypes
import re
import threading
from ctypes import wintypes
from PySide6.QtWidgets import QWidget, QLabel
from PySide6.QtCore import Qt, QRect, QPoint, Signal, QTimer, QByteArray, QBuffer, QIODevice
from PySide6.QtGui import (
    QPainter, QColor, QPen, QFont, QBrush, QCursor,
    QGuiApplication, QScreen,
)

from ..utils.label_matcher import (
    EDIT_CLASS_NAMES,
    detect_modality_from_text,
)

user32 = ctypes.windll.user32


# ================================================================
# 独立 OCR 函数（供 pacs_bridge 等无 Qt 依赖的模块直接调用）
# ================================================================
def clean_ocr_text(text: str) -> str:
    """清理 OCR 中文结果中多余的空白字符"""
    text = text.strip()  # 行首尾空白（OCR 常误加，两通道识别差异的主要来源）
    # CJK字符之间的空格/换行 → 去掉
    text = re.sub(r'(?<=[一-鿿㐀-䶿　-〿＀-￯])\s+'
                  r'(?=[一-鿿㐀-䶿　-〿＀-￯])', '', text)
    # CJK字符与ASCII字母数字之间的空格 → 去掉
    text = re.sub(r'(?<=[一-鿿㐀-䶿　-〿＀-￯])\s+'
                  r'(?=[a-zA-Z0-9])', '', text)
    text = re.sub(r'(?<=[a-zA-Z0-9])\s+'
                  r'(?=[一-鿿㐀-䶿　-〿＀-￯])', '', text)
    # 全角标点后的空格 → 去掉
    text = re.sub(r'(?<=[，。！？；：、》）」』】、：，])\s+', '', text)
    return text


def preprocess_for_ocr(pixmap, scale: int = 2, binarize: bool = True):
    """预处理截图以提升OCR识别率：放大 + 灰度化 + [大津二值化 + 暗色反转]

    步骤：
      1. scale 倍放大（平滑双三次插值，提升小字识别率；小框建议 3x）
      2. 灰度化（同时统计平均亮度，供暗色检测）
      3. binarize=True：大津二值化（自动阈值，阈值上浮15%保留细笔画）
      4. 暗色主题检测反转（黑字白底保持不变）

    binarize=False 时只做放大+灰度，保留抗锯齿过渡细节——Windows OCR
    对灰度图有内置自适应处理，部分场景（细笔画、浅色小字）灰度图反而
    比二值化图识别更准。双通道识别时二值化优先、灰度兜底。

    注意：不放锐化。锐化会让「用」「量」等细笔画字符变得更细，
    大津二值化时容易被误判为背景而丢失。
    """
    from PySide6.QtGui import QImage, QPixmap, QColor

    img = pixmap.toImage().convertToFormat(QImage.Format_ARGB32)
    w, h = img.width(), img.height()

    # ① 放大（倍数可调：小框 3x，大框 2x，由 ocr_region 传入）
    img = img.scaled(w * scale, h * scale, Qt.KeepAspectRatio, Qt.SmoothTransformation)
    nw, nh = img.width(), img.height()

    # ② 灰度化（同时统计平均亮度用于暗色检测）
    gray_vals = [[0] * nw for _ in range(nh)]
    total_v = 0
    for y in range(nh):
        for x in range(nw):
            c = img.pixelColor(x, y)
            v = (c.red() + c.green() + c.blue()) // 3
            gray_vals[y][x] = v
            total_v += v

    total_px = nw * nh

    # 灰度通道：不二值化，保留抗锯齿过渡细节（双通道识别兜底用）
    if not binarize:
        out_img = QImage(nw, nh, QImage.Format_Grayscale8)
        for y in range(nh):
            for x in range(nw):
                v = gray_vals[y][x]
                out_img.setPixelColor(x, y, QColor(v, v, v))
        if (total_v / total_px) < 100:
            out_img.invertPixels()
        return QPixmap.fromImage(out_img)

    # ③ 大津二值化（Otsu）：自动找最优阈值，分离前景/背景
    # （直方图构建仅二值化通道需要，灰度通道在上面已提前返回）
    hist = [0] * 256
    for y in range(nh):
        for x in range(nw):
            hist[gray_vals[y][x]] += 1

    sum_all = sum(i * hist[i] for i in range(256))
    w_bg = 0
    sum_bg = 0.0
    best_thresh = 128
    max_variance = 0.0

    for t in range(256):
        w_bg += hist[t]
        if w_bg == 0:
            continue
        w_fg = total_px - w_bg
        if w_fg == 0:
            break
        sum_bg += t * hist[t]
        mean_bg = sum_bg / w_bg
        mean_fg = (sum_all - sum_bg) / w_fg
        variance = w_bg * w_fg * (mean_bg - mean_fg) ** 2
        if variance > max_variance:
            max_variance = variance
            best_thresh = t

    # 阈值上浮15%，保留细笔画文字（如「用」「量」的细横画）
    best_thresh = min(int(best_thresh * 1.15), 240)

    # 应用二值化：文字（暗像素）→ 0 黑色，背景（亮像素）→ 255 白色
    out_img = QImage(nw, nh, QImage.Format_Grayscale8)
    for y in range(nh):
        for x in range(nw):
            v = 0 if gray_vals[y][x] < best_thresh else 255
            out_img.setPixelColor(x, y, QColor(v, v, v))

    # ④ 暗色主题兜底：平均亮度 < 100 → 白字黑底，需反转
    avg_v = total_v / total_px
    if avg_v < 100:
        out_img.invertPixels()

    return QPixmap.fromImage(out_img)


def ocr_region(r_left: int, r_top: int, r_right: int, r_bottom: int,
               pixmap=None) -> tuple[list, str | None]:
    """Windows OCR 识别框内文字，返回 ([(hwnd_placeholder, text, cx, cy), ...], error_str)

    可在任意线程调用（内部用 daemon 线程隔离 asyncio.run）。
    pacs_bridge.refresh_hwnds_from_config 可直接调用此函数做 OCR 标签识别。

    pixmap: 可选，预截取的框内区域截图。传入则跳过实时抓屏（避免弹窗遮挡）。

    识别增强：
      - 中文引擎优先（zh-Hans → zh-CN → en-US），避免英文引擎识别中文掉链子
      - 放大倍数按框大小动态调整（小框 3x 字太小放大更多），
        且不超过引擎 max_image_dimension 上限（超了引擎会反向缩小丢精度）
      - 双通道识别：二值化图优先，命中 CT/MRI 关键词即返回（时间减半）；
        未命中再识别灰度原图，两通道结果按文本去重并集合并（提升关键词检出率）
    """
    width = r_right - r_left
    height = r_bottom - r_top
    if width < 20 or height < 20:
        return [], "框选区域太小"

    try:
        from winrt.windows.media.ocr import OcrEngine
        from winrt.windows.graphics.imaging import BitmapDecoder
        from winrt.windows.storage.streams import InMemoryRandomAccessStream, DataWriter
        from winrt.windows.globalization import Language
    except ImportError as e:
        return [], f"winrt 未安装：{e}"

    # 1. 截取框内区域（只截一次，双通道复用）
    if pixmap is None:
        screen = QGuiApplication.primaryScreen()
        if screen is None:
            return [], "无法获取屏幕"
        pixmap = screen.grabWindow(0, r_left, r_top, width, height)

    # 2. 动态放大倍数：小框（检查部位标签）放大更多；不超引擎上限
    scale = 3 if (width < 800 or height < 400) else 2
    try:
        max_dim = int(OcrEngine.max_image_dimension)
    except Exception:
        max_dim = 0
    while max_dim > 0 and (width * scale > max_dim or height * scale > max_dim):
        scale -= 1
        if scale <= 1:
            break
    scale = max(scale, 1)

    # 3. OCR 异步逻辑（在独立线程中运行，避免 asyncio.run 阻塞 Qt 事件循环）
    def _encode_png(src):
        ba = QByteArray()
        buf = QBuffer(ba)
        buf.open(QIODevice.WriteOnly)
        src.save(buf, "PNG")
        png_bytes = bytes(ba.data())
        buf.close()
        return png_bytes

    async def _recognize(engine, png_bytes):
        """识别单张 PNG，返回 (labels, error_str)；labels 坐标为屏幕坐标"""
        stream = InMemoryRandomAccessStream()
        writer = DataWriter(stream.get_output_stream_at(0))
        writer.write_bytes(png_bytes)
        await writer.store_async()

        decoder = await BitmapDecoder.create_async(stream)
        sbmp = await decoder.get_software_bitmap_async()
        if sbmp is None:
            return None, "SoftwareBitmap 为 None"

        result = await engine.recognize_async(sbmp)
        if result is None:
            return None, "OCR 识别返回空结果"

        labels = []
        for line in result.lines:
            text = line.text.strip()
            if not text or len(text) <= 1:
                continue
            words = list(line.words)
            if words:
                first = words[0]
                last = words[-1]
                lx = first.bounding_rect.x
                ly = first.bounding_rect.y
                lw = last.bounding_rect.x + last.bounding_rect.width - lx
                lh = max(w.bounding_rect.height for w in words)
            else:
                lx, ly, lw, lh = 0, 0, 1, 1
            scale_x = width / sbmp.pixel_width if sbmp.pixel_width else 1
            scale_y = height / sbmp.pixel_height if sbmp.pixel_height else 1
            cx = r_left + lx * scale_x + lw * scale_x / 2
            cy = r_top + ly * scale_y + lh * scale_y / 2
            labels.append((0, text, cx, cy))
        if not labels:
            return None, "未识别到文字（框内可能无文字或字体过小/对比度低）"
        # 清理中文间多余空格
        labels = [(hwnd, clean_ocr_text(t), cx, cy) for hwnd, t, cx, cy in labels]
        return labels, None

    async def _ocr():
        # 中文引擎优先（检查部位文字以中文为主，CT/MRI 等英文词中文引擎同样支持）
        engine = None
        for lang_tag in ["zh-Hans", "zh-CN", "en-US"]:
            try:
                engine = OcrEngine.try_create_from_language(Language(lang_tag))
                if engine is not None:
                    break
            except Exception:
                continue
        if engine is None:
            # 兜底：用户配置文件语言（可能命中其他已安装语言包）
            engine = OcrEngine.try_create_from_user_profile_languages()
        if engine is None:
            return None, "Windows OCR 引擎不可用，请检查系统是否安装了中文语言包"

        # 双通道识别：二值化优先、灰度兜底，结果按文本去重并集合并
        combined = []
        seen = set()
        last_err = None
        for binarize in (True, False):
            proc = preprocess_for_ocr(pixmap, scale=scale, binarize=binarize)
            labels, err = await _recognize(engine, _encode_png(proc))
            if err:
                last_err = err
                continue
            for item in labels:
                # 双通道识别同一行文字时文本常有不可见空白差异（首尾空格等），
                # 归一化文本 + 中心坐标网格双重去重：两通道同一条只保留一次；
                # 坐标网格 8px，框内不同位置的真实重复文本（距离更远）不受影响
                key = (re.sub(r"\s+", "", item[1]),
                       round(item[2] / 8), round(item[3] / 8))
                if key in seen:
                    continue
                seen.add(key)
                combined.append(item)
            # 二值化通道已命中 CT/MRI 关键词 → 无需灰度通道（平均时间减半）
            if binarize and any(detect_modality_from_text(t) for _, t, _, _ in labels):
                break

        if not combined:
            return None, last_err or "OCR 引擎运行正常，但未识别到文字（框内可能无文字或字体过小/对比度低）"
        return combined, None

    result_holder = []
    error_holder = []

    def _run_in_thread():
        # WinRT 底层依赖 COM，非主线程需手动初始化（否则 OCR 可能静默失败）
        ctypes.windll.ole32.CoInitializeEx(None, 0)  # COINIT_MULTITHREADED
        try:
            result_holder.append(asyncio.run(_ocr()))
        except Exception as e:
            error_holder.append(str(e))
        finally:
            ctypes.windll.ole32.CoUninitialize()

    t = threading.Thread(target=_run_in_thread, daemon=True)
    t.start()
    # 双通道最坏耗时约为单通道两倍，超时放宽到 20 秒
    t.join(timeout=20)

    if t.is_alive():
        return [], "OCR 识别超时（20秒），请检查 Windows OCR 语言包是否安装"
    if error_holder:
        return [], f"OCR 异常：{error_holder[0]}"

    labels, err = result_holder[0]
    return (labels or []), (err or None)


class ScreenPicker(QWidget):
    """全屏半透明遮罩，PACS模式三框分步选择 + OCR独立模式"""

    # PACS 模式信号：(exam_hwnd, finding_hwnd, opinion_hwnd,
    #                  exam_text, finding_text, opinion_text)
    picked = Signal(int, int, int, str, str, str)
    # OCR 模式专用信号：框选完成 → 弹出结果弹窗
    ocr_done = Signal()

    _STEP_HINTS = [
        "① 请框选【检查部位/方法】的文字区域\n"
        "   （编辑框或标签文字均可，用于自动识别 CT/MRI）\n"
        "   按 Esc 跳过（不框检查部位）",
        "② 请框选【影像所见】编辑框\n"
        "   （仅框编辑框本身即可，不要包含标签）",
        "③ 请框选【诊断意见】编辑框\n"
        "   （仅框编辑框本身即可，不要包含标签）",
    ]

    def __init__(self, mode="pacs"):
        super().__init__()
        self._mode = mode  # "pacs" | "ocr"
        self._start = QPoint()
        self._end = QPoint()
        self._selecting = False
        self._rect = QRect()

        # 分步选择状态（PACS 模式）
        self._step = 0           # 0=检查部位, 1=影像所见, 2=诊断意见
        self._exam_rect = None
        self._finding_rect = None
        self._opinion_rect = None
        self._exam_skipped = False  # Esc 跳过检查部位

        # 全屏
        screen = QGuiApplication.primaryScreen()
        if screen:
            self.setGeometry(screen.geometry())
        else:
            self.setGeometry(0, 0, 1920, 1080)

        self.setWindowFlags(
            Qt.FramelessWindowHint
            | Qt.WindowStaysOnTopHint
            | Qt.Window
        )
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WA_ShowWithoutActivating, False)
        self.setCursor(Qt.CrossCursor)

        # 提示文字
        self._hint = QLabel(self)
        self._update_pick_hint()
        self._hint.setFont(QFont("Microsoft YaHei", 13, QFont.Bold))
        self._hint.setStyleSheet(
            "QLabel { color: white; background: rgba(0,0,0,180); "
            "padding: 16px 24px; border-radius: 8px; }"
        )
        self._hint.adjustSize()
        self._hint.move(30, 30)

        self.setContextMenuPolicy(Qt.NoContextMenu)

    def _update_pick_hint(self):
        """更新提示文字（OCR模式仅一行，PACS模式显示当前步骤）"""
        if self._mode == "ocr":
            self._hint.setText(
                "🔍 按住鼠标左键拖拽，框选要识别的文字区域\n"
                "   支持识别图片、网页、PDF 中不可复制的文字\n"
                "   按 Esc 取消"
            )
        else:
            self._hint.setText(self._STEP_HINTS[self._step])
        self._hint.adjustSize()

    def showEvent(self, event):
        super().showEvent(event)
        self.activateWindow()
        self.raise_()
        self.setFocus()

    def paintEvent(self, _):
        p = QPainter(self)
        p.fillRect(self.rect(), QColor(0, 0, 0, 30))
        # 已完成步骤的矩形（半透明绿）
        for r in (self._exam_rect, self._finding_rect, self._opinion_rect):
            if r is not None:
                p.fillRect(r, QColor(0, 200, 100, 20))
                pen = QPen(QColor(0, 200, 100, 120), 1)
                p.setPen(pen)
                p.drawRect(r)
        # 当前正在拖拽的矩形
        if self._selecting and not self._rect.isEmpty():
            p.fillRect(self._rect, QColor(255, 255, 255, 30))
            pen = QPen(QColor(0, 200, 255, 220), 2)
            p.setPen(pen)
            p.drawRect(self._rect)

    def mousePressEvent(self, e):
        if e.button() == Qt.LeftButton:
            self._start = e.position().toPoint()
            self._end = self._start
            self._selecting = True
            self._hint.hide()

    def mouseMoveEvent(self, e):
        if self._selecting:
            self._end = e.position().toPoint()
            self._rect = QRect(self._start, self._end).normalized()
            self.update()

    def mouseReleaseEvent(self, e):
        if e.button() != Qt.LeftButton or not self._selecting:
            return
        self._selecting = False
        self._end = e.position().toPoint()
        self._rect = QRect(self._start, self._end).normalized()

        if self._mode == "ocr" or self._rect.width() < 20 or self._rect.height() < 20:
            # OCR 模式 / 框太小 → 立即处理
            self.hide()
            self._do_pick()
            return

        # PACS 模式：分步收集
        if self._step == 0:
            self._exam_rect = QRect(self._rect)
            self._step = 1
        elif self._step == 1:
            self._finding_rect = QRect(self._rect)
            self._step = 2
        else:
            self._opinion_rect = QRect(self._rect)
            self.hide()
            self._do_pick()
            return

        # 准备下一步
        self._rect = QRect()
        self._update_pick_hint()
        self._hint.show()
        self.update()

    def keyPressEvent(self, e):
        if e.key() == Qt.Key_Escape:
            if self._mode == "pacs" and self._step == 0:
                # 第一步按 Esc → 跳过检查部位
                self._exam_skipped = True
                self._step = 1
                self._rect = QRect()
                self._update_pick_hint()
                self._hint.show()
                self.update()
            else:
                self.hide()
                if self._mode == "ocr":
                    self.ocr_done.emit()
                else:
                    self.picked.emit(0, 0, 0, "", "", "")

    def _do_pick(self):
        """框选完成 → 三矩形各自处理 → 零猜测、零误判"""
        # ---- OCR 独立模式：纯文字识别 ----
        if self._mode == "ocr":
            r = self._rect
            if r.width() < 20 or r.height() < 20:
                self._show_ocr_result("框选区域太小，请重试")
                # 必须发信号收尾：否则对话框永不恢复主窗口/按钮（与失败路径一致）
                self.ocr_done.emit()
            else:
                QTimer.singleShot(0, lambda: self._do_ocr_pick(
                    r.left(), r.top(), r.right(), r.bottom()))
            return

        # ---- PACS 模式：三个小矩形各自找编辑框 ----
        exam_hwnd, exam_text = self._pick_one_rect(self._exam_rect, allow_empty=True)
        finding_hwnd, finding_text = self._pick_one_rect(self._finding_rect)
        opinion_hwnd, opinion_text = self._pick_one_rect(self._opinion_rect)

        if not finding_hwnd or not opinion_hwnd:
            self.picked.emit(
                0, 0, 0, exam_text or "",
                finding_text or "未找到编辑框",
                opinion_text or "未找到编辑框"
            )
            return

        # CT/MRI 检测：exam_text 优先，不足时补 finding/opinion
        all_texts = [t for t in (exam_text, finding_text, opinion_text) if t]
        all_blob = "\n".join(all_texts)
        modality = detect_modality_from_text(all_blob) if all_blob.strip() else ""

        # 存储三个矩形坐标（供 pacs_config_dialog 读取）
        def _rect_tuple(r):
            return (r.left(), r.top(), r.right(), r.bottom()) if r else None
        self._exam_rect_tuple = _rect_tuple(self._exam_rect)
        self._finding_rect_tuple = _rect_tuple(self._finding_rect)
        self._opinion_rect_tuple = _rect_tuple(self._opinion_rect)
        self._detected_modality = modality
        # 不再需要 force_ocr（OCR 由 refresh_hwnds_from_config 按需触发）
        self._force_ocr_labels = False

        self.picked.emit(
            exam_hwnd, finding_hwnd, opinion_hwnd,
            exam_text or "(未找到编辑框或文字)",
            finding_text or "(空)",
            opinion_text or "(空)"
        )

    # ================================================================
    # 辅助方法
    # ================================================================

    def _pick_one_rect(self, rect, allow_empty=False):
        """单个矩形：枚举编辑框 → 取面积最大的 → WM_GETTEXT 读文字。
        allow_empty=True 时允许返回 (0, "")（检查部位可选）。
        返回 (hwnd, text)
        """
        if rect is None:
            return (0, "") if allow_empty else (0, "未框选")

        r_left, r_top = rect.left(), rect.top()
        r_right, r_bottom = rect.right(), rect.bottom()

        edits = []
        self._collect_edits_in_rect(r_left, r_top, r_right, r_bottom, edits)

        if not edits:
            if allow_empty:
                # 框内无编辑框 → 尝试 OCR 识别静态标签文字（常见于检查部位）
                try:
                    labels, _ = self._ocr_labels(r_left, r_top, r_right, r_bottom)
                    if labels:
                        text = " ".join(self._clean_ocr_text(t) for _, t, _, _ in labels)
                        if text.strip():
                            return (0, text.strip())
                except Exception:
                    pass
                return (0, "")
            return (0, "框内未找到编辑框")

        # 取面积最大的编辑框
        edits.sort(key=lambda e: e[5], reverse=True)
        hwnd = edits[0][0]
        text = self._read_text(hwnd)
        return (hwnd, text or "")

    def _collect_edits_in_rect(self, r_left, r_top, r_right, r_bottom, result):
        """枚举框内可见顶层窗口的子控件，仅收集编辑框"""
        top_windows = []
        WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        cb_refs = []

        @WNDENUMPROC
        def _enum_top(hwnd, _):
            cb_refs.append(_enum_top)
            if user32.IsWindowVisible(hwnd):
                rect = wintypes.RECT()
                if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    if rect.right > r_left and rect.left < r_right and \
                       rect.bottom > r_top and rect.top < r_bottom:
                        top_windows.append(hwnd)
            return True

        user32.EnumWindows(_enum_top, 0)

        for top_hwnd in top_windows:
            child_hwnds = []
            pending = [top_hwnd]
            seen = set()
            cb_refs2 = []

            while pending:
                ph = pending.pop(0)

                @WNDENUMPROC
                def _enum_child(child_hwnd, _):
                    cb_refs2.append(_enum_child)
                    try:
                        if child_hwnd and child_hwnd not in seen:
                            seen.add(child_hwnd)
                            child_hwnds.append(child_hwnd)
                            pending.append(child_hwnd)
                    except:
                        pass
                    return True

                try:
                    user32.EnumChildWindows(ph, _enum_child, 0)
                except:
                    pass

                if len(child_hwnds) > 5000:
                    break

            for hwnd in child_hwnds:
                try:
                    if not user32.IsWindowVisible(hwnd):
                        continue
                    cn_buf = ctypes.create_unicode_buffer(256)
                    user32.GetClassNameW(hwnd, cn_buf, 256)
                    cn = cn_buf.value.lower()
                    if not (cn in EDIT_CLASS_NAMES or "edit" in cn):
                        continue
                    rect = wintypes.RECT()
                    if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                        continue
                    if rect.right <= r_left or rect.left >= r_right or \
                       rect.bottom <= r_top or rect.top >= r_bottom:
                        continue
                    area = (rect.right - rect.left) * (rect.bottom - rect.top)
                    result.append((hwnd, rect.top, rect.left, rect.bottom,
                                   rect.right, area, True))
                except:
                    continue

    def _read_text(self, hwnd):
        length = user32.SendMessageW(hwnd, 0x000E, 0, 0)
        if length <= 0:
            return ""
        buf = ctypes.create_unicode_buffer(min(length + 1, 512))
        user32.SendMessageW(hwnd, 0x000D, min(length + 1, 512), buf)
        return buf.value[:100]

    @staticmethod
    def _preprocess_for_ocr(pixmap):
        """预处理截图以提升OCR识别率（委托给模块级函数）"""
        return preprocess_for_ocr(pixmap)

    def _ocr_labels(self, r_left, r_top, r_right, r_bottom, pixmap=None):
        """OCR 识别框内文字，返回 (labels, error_str)"""
        return ocr_region(r_left, r_top, r_right, r_bottom, pixmap)

    @staticmethod
    def _clean_ocr_text(text: str) -> str:
        """清理 OCR 中文结果中多余的空白字符（委托给模块级函数）"""
        return clean_ocr_text(text)

    def _do_ocr_pick(self, r_left, r_top, r_right, r_bottom):
        """OCR 独立模式：延迟执行，避免 asyncio.run 阻塞事件循环"""
        try:
            labels, ocr_err = self._ocr_labels(r_left, r_top, r_right, r_bottom)
        except Exception as e:
            self._show_ocr_result(f"OCR 识别异常：{e}")
            self.ocr_done.emit()
            return
        if not labels:
            err = ocr_err or "未识别到文字"
            self._show_ocr_result(f"识别失败：{err}\n\n请尝试：\n"
                                   "• 确保框内文字清晰、对比度高\n"
                                   "• 避免框选过小或过大的区域\n"
                                   "• 检查 Windows 是否安装了中文语言包\n"
                                   "  （设置 → 时间和语言 → 语言 → 添加语言 → 中文(简体)）")
            self.ocr_done.emit()
            return
        text = "\n".join(self._clean_ocr_text(item[1]) for item in labels)
        self._show_ocr_result(text)
        self.ocr_done.emit()

    def _show_ocr_result(self, text: str):
        """显示 OCR 识别结果对话框（只读 + 一键复制）"""
        from PySide6.QtWidgets import QDialog, QVBoxLayout, QTextEdit, QPushButton

        dlg = QDialog(None)
        dlg.setWindowTitle("OCR 文字识别结果")
        dlg.setWindowFlags(Qt.WindowStaysOnTopHint | Qt.Window)
        dlg.setMinimumSize(520, 360)
        dlg.setStyleSheet(
            "QDialog { background-color: #3D4248; }"
            "QTextEdit { background-color: #D4E2D6; border: 2px solid #B0C4B0; "
            "border-radius: 4px; padding: 10px; font-size: 10pt; "
            "font-family: 'Microsoft YaHei'; }"
            "QPushButton { background-color: #4A90D9; color: white; "
            "border: none; border-radius: 4px; padding: 8px 24px; "
            "font-size: 11pt; font-weight: bold; }"
            "QPushButton:hover { background-color: #5BA0E9; }"
        )

        layout = QVBoxLayout(dlg)
        layout.setSpacing(12)

        edit = QTextEdit()
        edit.setReadOnly(True)
        edit.setPlainText(text)
        layout.addWidget(edit)

        btn = QPushButton("📋 一键复制（同时关闭）")
        def _copy():
            QGuiApplication.clipboard().setText(edit.toPlainText())
            btn.setText("✅ 已复制")
            dlg.accept()  # 复制后关闭弹窗 → 连锁关闭 PACS 设置
        btn.clicked.connect(_copy)
        layout.addWidget(btn)

        # 确保弹窗浮到最前面（OCR 处理有延迟，期间其他窗口可能抢焦点）
        dlg.raise_()
        dlg.activateWindow()
        dlg.exec()

