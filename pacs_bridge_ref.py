"""PACS 报告系统交互模块（纯 ctypes，零额外依赖）

实现：查找 PACS 窗口 → 枚举子控件 → 三矩形各自定位编辑框 → WM_SETTEXT 投放
"""
import ctypes
from ctypes import wintypes
import os
import json
import re

from .resource_path import get_user_dir
from .label_matcher import EDIT_CLASS_NAMES

# ============================================================
# Win32 API 声明
# ============================================================
user32 = ctypes.windll.user32

# 回调函数类型：EnumWindows / EnumChildWindows
WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

# SendMessage 常量
WM_SETTEXT = 0x000C
WM_GETTEXT = 0x000D
WM_GETTEXTLENGTH = 0x000E

# ============================================================
# 配置管理
# ============================================================
def get_pacs_config() -> dict:
    """读取 PACS 配置，文件不存在时返回默认值"""
    config_path = os.path.join(get_user_dir(), "pacs_config.json")
    if os.path.exists(config_path):
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except (json.JSONDecodeError, OSError):
            pass
    return {}


def save_pacs_config(config: dict) -> bool:
    """保存 PACS 配置"""
    user_dir = get_user_dir()
    os.makedirs(user_dir, exist_ok=True)
    config_path = os.path.join(user_dir, "pacs_config.json")
    # 过滤运行时缓存（_all_edit_texts 是临时文字快照，不应持久化）
    clean = {k: v for k, v in config.items() if k != "_all_edit_texts"}
    try:
        with open(config_path, "w", encoding="utf-8") as f:
            json.dump(clean, f, ensure_ascii=False, indent=2)
        return True
    except OSError:
        return False


def _get_edit_text(hwnd: int) -> str | None:
    """通过 WM_GETTEXT 读取编辑框文本（跨进程安全）。

    Returns:
        编辑框文本，空字符串表示编辑框为空，None 表示读取失败
    """
    # 步骤 1：查询文本长度
    length = user32.SendMessageW(hwnd, WM_GETTEXTLENGTH, 0, 0)
    if length < 0:
        return None  # 控件不支持或出错
    if length == 0:
        return ""  # 空文本

    # 步骤 2：分配缓冲区并读取
    buf = ctypes.create_unicode_buffer(length + 1)
    result = user32.SendMessageW(hwnd, WM_GETTEXT, length + 1, buf)
    if result <= 0:
        return None  # 读取失败
    return buf.value


def _set_edit_text(hwnd: int, text: str) -> bool:
    """通过 WM_SETTEXT 直接设置编辑框文本。

    Windows 编辑框需要 \\r\\n 换行，Qt 用 \\n，统一转换后写入。
    写完后用 InvalidateRect 强制重绘（不改变文本内容）。
    """
    # 规范化换行符：先统一为 \n，再转 \r\n
    text = text.replace("\r\n", "\n").replace("\n", "\r\n")
    result = user32.SendMessageW(hwnd, WM_SETTEXT, 0, text)
    # 强制重绘（纯图形操作，不动文本）
    user32.InvalidateRect(hwnd, None, True)
    user32.UpdateWindow(hwnd)
    return result == 1  # WM_SETTEXT 成功返回 TRUE(1)


# ============================================================
# 验证句柄是否仍然有效
# ============================================================
def is_hwnd_valid(hwnd: int) -> bool:
    """检查窗口句柄是否仍然有效"""
    if not hwnd:
        return False
    return bool(user32.IsWindow(hwnd))


def get_configured_hwnds(config: dict) -> tuple[int | None, int | None, int | None]:
    """从配置中读取框选的编辑框句柄，验证有效性后返回。

    Returns:
        (exam_hwnd, finding_hwnd, opinion_hwnd)，exam_hwnd 可为 None（未找到检查部位控件）
    """
    e_hwnd = config.get("exam_area_hwnd", 0)
    f_hwnd = config.get("finding_hwnd", 0)
    o_hwnd = config.get("opinion_hwnd", 0)
    if not (f_hwnd and o_hwnd and is_hwnd_valid(f_hwnd) and is_hwnd_valid(o_hwnd)):
        return (None, None, None)
    # 影像所见与诊断意见指向同一编辑框 = 框选/重扫错误（矩形重叠或两框共用控件）。
    # 必须拦截：推送会互相覆盖，获取会读到相同内容洗掉本地报告
    if f_hwnd == o_hwnd:
        return (None, None, None)
    # 检查部位可选（可能未找到），但影像所见/诊断意见必须有
    e_valid = e_hwnd and is_hwnd_valid(e_hwnd)
    return (e_hwnd if e_valid else None, f_hwnd, o_hwnd)


def _rect_hits(rect, e) -> bool:
    """编辑框元组 e=(hwnd, top, left, bottom, right, area, True) 是否与 rect 相交"""
    return not (e[4] <= rect[0] or e[2] >= rect[2] or
                e[3] <= rect[1] or e[1] >= rect[3])


def refresh_hwnds_from_config(config: dict, ocr_func=None) -> tuple[int | None, int | None, int | None]:
    """句柄失效时，用已保存的三个小矩形重新扫描编辑框，自动找回新句柄。

    PACS 换一个患者报告时编辑框被销毁重建，界面位置不变，
    此函数在三个小矩形内各自枚举编辑框，取面积最大者作为目标句柄。

    性能：全窗口控件枚举只做一次（_collect_all_edits），三个矩形共享结果，
    避免 WPS 大控件树被遍历 3 次冻结主线程。调用方仍应节流（60秒冷却）。

    Args:
        config: PACS 配置字典，需含 finding_rect / opinion_rect
        ocr_func: 可选，OCR 函数 ocr_region(l,t,r,b) -> (labels, err)
                  仅当 force_ocr_labels=True 且 exam 框内无编辑框时触发

    Returns:
        (exam_hwnd, finding_hwnd, opinion_hwnd)，成功则同时更新 config 并自动保存
    """
    # 检查是否有三矩形配置（新版）还是旧 pick_rect（需重新框选）
    def _valid_rect(r) -> bool:
        # 必须为 [left, top, right, bottom] 4 个数字，否则 min() 会 StopIteration/TypeError
        return (isinstance(r, (list, tuple)) and len(r) == 4
                and all(isinstance(v, (int, float)) for v in r))

    rects = {
        "exam": config.get("exam_rect"),
        "finding": config.get("finding_rect"),
        "opinion": config.get("opinion_rect"),
    }
    if not _valid_rect(rects["finding"]) or not _valid_rect(rects["opinion"]):
        # 旧版配置、未配置或损坏 → 返回空，提示用户重新框选
        return (None, None, None)

    # 全窗口枚举一次，三个矩形共用（大幅减少主线程冻结时间）
    # 传三矩形包围盒过滤顶层窗口：与包围盒不相交的窗口不可能含目标编辑框
    bbox = [
        min(r[0] for r in rects.values() if r and len(r) == 4),
        min(r[1] for r in rects.values() if r and len(r) == 4),
        max(r[2] for r in rects.values() if r and len(r) == 4),
        max(r[3] for r in rects.values() if r and len(r) == 4),
    ]
    all_edits = _collect_all_edits(bbox)

    result_hwnds = {}

    for role in ("exam", "finding", "opinion"):
        rect = rects[role]
        if not rect or len(rect) != 4:
            continue

        edits = [e for e in all_edits if _rect_hits(rect, e)]
        if not edits:
            # exam 框内无编辑框 → 如果 force_ocr=True 则 OCR 读标签文字
            if role == "exam" and ocr_func and config.get("force_ocr_labels"):
                try:
                    ocr_labels, _ = ocr_func(*rect)
                    if ocr_labels:
                        ocr_text = " ".join(t for _, t, _, _ in ocr_labels if t)
                        if ocr_text.strip():
                            config["exam_static_text"] = ocr_text
                except Exception:
                    pass
            continue

        # 取面积最大的编辑框
        edits.sort(key=lambda e: e[5], reverse=True)
        result_hwnds[role] = edits[0][0]

    exam_hwnd = result_hwnds.get("exam", 0)
    finding_hwnd = result_hwnds.get("finding", 0)
    opinion_hwnd = result_hwnds.get("opinion", 0)

    if not finding_hwnd or not opinion_hwnd:
        return (None, None, None)
    # 两个角色取到同一编辑框（矩形重叠/两框共用控件）→ 配置是错的，
    # 不保存，避免后续推送互相覆盖、获取读到相同内容
    if finding_hwnd == opinion_hwnd:
        return (None, None, None)

    # 更新配置并保存
    config["exam_area_hwnd"] = exam_hwnd
    config["finding_hwnd"] = finding_hwnd
    config["opinion_hwnd"] = opinion_hwnd
    save_pacs_config(config)

    return (exam_hwnd if exam_hwnd else None, finding_hwnd, opinion_hwnd)


def refresh_exam_hwnd(config: dict) -> int:
    """仅重扫检查部位矩形，找回失效的检查部位编辑框句柄。

    PACS 切病人时检查部位小框常被销毁重建（大框复用），
    此函数独立重扫 exam_rect，成功则更新配置并保存。

    Returns:
        新句柄；矩形内无编辑框返回 0
    """
    rect = config.get("exam_rect")
    if not (isinstance(rect, (list, tuple)) and len(rect) == 4
            and all(isinstance(v, (int, float)) for v in rect)):
        return 0
    edits = _enum_edits_in_rect(*rect)
    if not edits:
        return 0
    edits.sort(key=lambda e: e[5], reverse=True)
    hwnd = edits[0][0]
    config["exam_area_hwnd"] = hwnd
    save_pacs_config(config)
    return hwnd


def _collect_all_edits(bbox=None) -> list:
    """全窗口枚举一次，收集所有可见编辑框（矩形筛选由调用方做）。

    返回 [(hwnd, top, left, bottom, right, area, True), ...]
    慢操作：WPS/PACS 控件树可达数千节点，主线程调用必须节流，
    且一次收集供多个矩形复用（refresh_hwnds_from_config）。

    Args:
        bbox: [left, top, right, bottom] 可选。只枚举与包围盒相交的顶层窗口，
              避免屏幕上有浏览器/IDE 等大控件树应用时枚举范围失控。
    """
    top_hwnds = []
    cb_refs = []

    @WNDENUMPROC
    def _enum_top(hwnd, _):
        cb_refs.append(_enum_top)
        if user32.IsWindowVisible(hwnd):
            if bbox:
                rect = wintypes.RECT()
                if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    return True
                if rect.right <= bbox[0] or rect.left >= bbox[2] or \
                   rect.bottom <= bbox[1] or rect.top >= bbox[3]:
                    return True
            top_hwnds.append(hwnd)
        return True

    user32.EnumWindows(_enum_top, 0)
    edits = []

    for top_hwnd in top_hwnds:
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
                area = (rect.right - rect.left) * (rect.bottom - rect.top)
                edits.append((hwnd, rect.top, rect.left, rect.bottom,
                              rect.right, area, True))
            except:
                continue

    return edits


def _enum_edits_in_rect(r_left: int, r_top: int, r_right: int, r_bottom: int) -> list:
    """枚举矩形区域内所有可见编辑框（内部一次全枚举 + 几何筛选）。"""
    all_edits = _collect_all_edits([r_left, r_top, r_right, r_bottom])
    return [e for e in all_edits
            if not (e[4] <= r_left or e[2] >= r_right or
                    e[3] <= r_top or e[1] >= r_bottom)]


# ============================================================
# 直接句柄操作（框选模式，优先使用）
# ============================================================
def push_direct(finding_hwnd: int, opinion_hwnd: int,
                report_text: str, diag_text: str) -> dict:
    """通过已知句柄直接推送，不依赖窗口标题或标签定位。

    Returns:
        {"success": bool, "method": str, "message": str}
    """
    if not is_hwnd_valid(finding_hwnd) or not is_hwnd_valid(opinion_hwnd):
        return {
            "success": False,
            "method": "direct",
            "message": "PACS 编辑框句柄已失效，请重新框选。",
        }

    ok1 = _set_edit_text(finding_hwnd, report_text)
    ok2 = _set_edit_text(opinion_hwnd, diag_text)

    if ok1 and ok2:
        return {
            "success": True,
            "method": "direct",
            "message": "已推送到 PACS（影像所见 + 诊断意见）",
        }
    else:
        return {
            "success": False,
            "method": "direct",
            "message": "推送失败（编辑框不支持直接写入）。\n请使用软件复制按钮手动粘贴。",
        }


def fetch_direct(exam_hwnd: int, finding_hwnd: int, opinion_hwnd: int) -> dict:
    """通过已知句柄直接读取并剪切，不依赖窗口标题或标签定位。

    Returns:
        {"success": bool, "message": str, "exam_text": str, "report_text": str, "diag_text": str}
    """
    if not is_hwnd_valid(finding_hwnd) or not is_hwnd_valid(opinion_hwnd):
        return {
            "success": False,
            "message": "PACS 编辑框句柄已失效，请重新框选。",
            "exam_text": "",
            "report_text": "",
            "diag_text": "",
        }

    exam_text = _get_edit_text(exam_hwnd) if is_hwnd_valid(exam_hwnd) else ""
    report_text = _get_edit_text(finding_hwnd)
    diag_text = _get_edit_text(opinion_hwnd)

    if report_text is not None and diag_text is not None:
        # 读取成功后清空 PACS（剪切，仅影像所见和诊断意见，检查部位不动）
        _set_edit_text(finding_hwnd, "")
        _set_edit_text(opinion_hwnd, "")
        return {
            "success": True,
            "message": "已从 PACS 剪切（影像所见 + 诊断意见）",
            "exam_text": exam_text or "",
            "report_text": report_text,
            "diag_text": diag_text,
        }
    else:
        return {
            "success": False,
            "message": "编辑框不支持直接读取。\n请手动复制粘贴。",
            "exam_text": "",
            "report_text": "",
            "diag_text": "",
        }


