"""
xixiの待办清单 · Liquid Glass 桌面应用
=====================================
宿主层：pywebview (Edge WebView2 / Chromium 内核)
数据层：%APPDATA%\\xixi-todo\\todos.json
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes
import json
import os
import re
import hashlib
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def _enable_dpi_awareness() -> None:
    """进程级 PerMonitorV2 DPI 感知，必须在创建窗口 / import webview 之前调用。

    否则 150% 缩放下 webview.screens 拿到物理像素（2560x1600），而 pywebview
    winforms 的 move/resize 接收逻辑像素并内部再乘 1.5，贴边收起坐标被二次放大
    到屏幕外（2540 -> 3810），窗口「消失」。
    """
    if sys.platform != "win32":
        return
    try:
        # -4 = DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        return
    except Exception:
        pass
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


_enable_dpi_awareness()

import webview

import webdav_sync
from tray import SW_HIDE, SW_SHOW, TrayIcon

APP_NAME = "xixiの待办清单"
APP_ID = "xixi-todo"
OLD_APP_ID = "TodoGlass"          # 改名前的数据目录，用于自动迁移
VERSION = "1.9.5"
REPO = "NiUKinGDoM/xixi-todo-desktop"

# 界面上显示的短名，用户可在菜单里改（小卡片标题 / 侧边栏 / 窗口标题共用）
DEFAULT_APP_NAME = "xixiの待办"

# --------------------------------------------------------------------------
# 路径
# --------------------------------------------------------------------------


def _resource_dir() -> Path:
    """定位 ui 资源目录（兼容 PyInstaller 单文件模式）。"""
    if getattr(sys, "frozen", False):
        base = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    else:
        base = Path(__file__).resolve().parent
    return base / "ui"


def _data_dir() -> Path:
    # 允许用环境变量指定数据目录（测试用临时目录隔离，避免污染真实数据；
    # 也可以把程序和配置放在同一文件夹里做绿色版）
    override = os.environ.get("XIXI_TODO_DATA_DIR")
    if override:
        d = Path(override)
        d.mkdir(parents=True, exist_ok=True)
        return d

    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    d = Path(base) / APP_ID
    d.mkdir(parents=True, exist_ok=True)
    _migrate_old_data(Path(base) / OLD_APP_ID, d)
    return d


def _migrate_old_data(old: Path, new: Path) -> None:
    """软件改过名字，把旧目录的数据搬过来一次。

    只在「旧目录有数据、新目录还没有」时执行，避免覆盖用户后来的修改。
    """
    try:
        if not old.is_dir():
            return
        marker = new / ".migrated"
        if marker.exists():
            return

        copied = 0
        # ★2026-12-07 补 sync.json / todos.meta.json：
        #   只搬待办不搬同步配置，从旧名升级上来的人会莫名其妙丢掉 WebDAV 设置；
        #   meta 不搬则本地时间戳归零，首次同步容易误判谁新、用云端覆盖本地。
        for name in ("todos.json", "groups.json", "window.json",
                     "sync.json", "todos.meta.json",
                     "categories.json", "categories.meta.json"):
            src = old / name
            dst = new / name
            if src.exists() and not dst.exists():
                dst.write_bytes(src.read_bytes())
                copied += 1

        if copied:
            _log(f"migrated {copied} file(s) from {old.name} to {new.name}")
        marker.touch()
    except Exception as exc:
        _log(f"migrate failed: {exc}")


DATA_FILE = _data_dir() / "todos.json"
CATEGORIES_FILE = _data_dir() / "categories.json"
NOTIFIED_FILE = _data_dir() / "notified.json"
STATE_FILE = _data_dir() / "window.json"
LOG_FILE = _data_dir() / "app.log"

# 默认分类定义（与手机端 Categories.DEFAULT 及 ui/app.js 完全一致）
DEFAULT_CATEGORIES = [
    {"name": "收集箱", "color": "#4B82DC"},
    {"name": "自媒体", "color": "#F39942"},
    {"name": "工作", "color": "#D64BD6"},
    {"name": "看书", "color": "#4C97A8"},
    {"name": "电影", "color": "#4CCB78"},
    {"name": "购物", "color": "#B98F6C"},
    {"name": "生活", "color": "#6BA8E8"},
    {"name": "学习", "color": "#9B8CE8"},
]


def normalize_categories(raw: Any) -> list[dict[str, str]]:
    """校验云端/本地分类定义：同名去重、颜色格式、名称长度与手机端一致。"""
    out: list[dict[str, str]] = []
    if isinstance(raw, list):
        for c in raw:
            if not isinstance(c, dict):
                continue
            name = str(c.get("name", "")).strip()[:12]
            color = str(c.get("color", "")).strip()
            if name and re.fullmatch(r"#[0-9A-Fa-f]{6}", color) and all(
                x["name"] != name for x in out
            ):
                out.append({"name": name, "color": color})
    return out or [dict(c) for c in DEFAULT_CATEGORIES]

# 窗口尺寸（迷你桌面卡片 / 完整视图）
MINI_W, MINI_H = 380, 560
FULL_W, FULL_H = 1080, 720
MINI_MIN = (300, 400)

# 迷你卡片的几档尺寸：(宽, 高, 名称)
MINI_PRESETS = [
    (320, 470, "紧凑"),
    (380, 560, "标准"),
    (460, 660, "宽大"),
]

# 拖动窗口后距离屏幕边缘多少像素内自动吸附
EDGE_SNAP_PX = 30

# 收进屏幕边缘时的小条尺寸（薄边 × 长边）
COLLAPSE_THIN, COLLAPSE_LONG = 20, 104

# 开机自启动：写 HKCU 的 Run 键，和安装包共用同一个值名，
# 这样「安装时勾选」和「设置里打开」不会互相打架。
AUTOSTART_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
# 值名允许被环境变量覆盖：自动化测试要用真实注册表路径验证开关，
# 但绝不能碰用户真正的启动项，所以挂一个测试专用名字。
AUTOSTART_NAME = os.environ.get("XIXI_TODO_REG_NAME") or "XiXiTodo"


def _log(msg: str) -> None:
    try:
        stamp = time.strftime("%Y-%m-%d %H:%M:%S")
        with LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(f"[{stamp}] {msg}\n")
    except Exception:
        pass


def _atomic_write_text(path: Path, text: str, retries: int = 4) -> bool:
    """原子写文本：先写唯一临时文件，再替换目标。

    临时文件名带进程号与线程号。以前固定叫 xxx.tmp，只要同时存在两个进程
    （比如更新时新旧版本短暂并存），后一个就会撞上「文件被占用」，
    日志里刷一串 Permission denied，窗口状态直接丢。
    另外杀毒软件偶尔会短暂锁住刚写完的文件，所以替换失败时重试几次。
    """
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(text, encoding="utf-8")
    except Exception as exc:
        _log(f"write {tmp.name} failed: {exc}")
        return False
    for i in range(retries):
        try:
            os.replace(tmp, path)
            return True
        except Exception as exc:
            if i == retries - 1:
                _log(f"replace {path.name} failed: {exc}")
                break
            time.sleep(0.05 * (i + 1))
    try:
        tmp.unlink()
    except Exception:
        pass
    return False


# --------------------------------------------------------------------------
# 数据存储
# --------------------------------------------------------------------------


class JsonList:
    """通用 JSON 数组存取，带原子写入与损坏备份。"""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.Lock()

    def load(self) -> list:
        with self._lock:
            if not self.path.exists():
                return []
            try:
                data = json.loads(self.path.read_text(encoding="utf-8"))
                return data if isinstance(data, list) else []
            except Exception as exc:
                _log(f"load {self.path.name} failed: {exc}")
                try:
                    # 目标名带时间戳：固定叫 xxx.json.corrupt 的话，
                    # 第二次损坏时 rename 撞上已存在的备份会失败，
                    # 坏文件留在原地，之后每次启动都再撞一遍。
                    stamp = time.strftime("%Y%m%d-%H%M%S")
                    self.path.rename(self.path.with_name(f"{self.path.name}.{stamp}.corrupt"))
                except Exception as rename_exc:
                    _log(f"backup corrupt {self.path.name} failed: {rename_exc}")
                return []

    def save(self, items: list) -> bool:
        with self._lock:
            ok = _atomic_write_text(
                self.path, json.dumps(items, ensure_ascii=False, indent=2)
            )
            if not ok:
                _log(f"save {self.path.name} failed")
            return ok


class Store(JsonList):
    """待办数据。"""


# --------------------------------------------------------------------------
# 窗口状态（模式 / 置顶 / 位置尺寸）
# --------------------------------------------------------------------------

DEFAULT_STATE = {
    "mode": "mini",
    "on_top": True,
    "snap": True,
    "app_name": DEFAULT_APP_NAME,
    "mini_preset": 1,
    "collapsed": False,
    "collapse_edge": "",
    # 两种收边方式互斥，默认用「最小化时收」——
    # 它由用户主动点最小化触发，比拖拽自动收更可控
    "collapse_min": True,
    "auto_collapse": False,
    "close_action": "quit",
    # ★2026-12-16 默认不在 Windows 任务栏显示窗口按钮，只在托盘
    "hide_taskbar": True,
    # ★2026-12-25 卡片视图与分类功能（与手机端一致，默认关闭卡片视图、开启分类）
    "card_view": False,
    "category_on": True,
    "mini": {"x": None, "y": None, "w": MINI_W, "h": MINI_H},
    "full": {"x": None, "y": None, "w": FULL_W, "h": FULL_H},
}


def load_state() -> dict:
    state = {
        "mode": DEFAULT_STATE["mode"],
        "on_top": DEFAULT_STATE["on_top"],
        "snap": DEFAULT_STATE["snap"],
        "app_name": DEFAULT_STATE["app_name"],
        "mini_preset": DEFAULT_STATE["mini_preset"],
        "collapsed": False,
        "collapse_edge": "",
        "collapse_min": DEFAULT_STATE["collapse_min"],
        "auto_collapse": DEFAULT_STATE["auto_collapse"],
        "close_action": "quit",
        "card_view": DEFAULT_STATE["card_view"],
        "category_on": DEFAULT_STATE["category_on"],
        "mini": dict(DEFAULT_STATE["mini"]),
        "full": dict(DEFAULT_STATE["full"]),
    }
    # 收起是临时状态：上次退出时如果是贴边小条（甚至被强杀），
    # 这次冷启动必须正常打开，不能一开机就是一条 20px 的缝。
    state["collapsed"] = False
    state["collapse_edge"] = ""

    try:
        if STATE_FILE.exists():
            raw = json.loads(STATE_FILE.read_text("utf-8"))
            if isinstance(raw, dict):
                if raw.get("mode") in ("mini", "full"):
                    state["mode"] = raw["mode"]
                if isinstance(raw.get("on_top"), bool):
                    state["on_top"] = raw["on_top"]
                if isinstance(raw.get("collapse_min"), bool):
                    state["collapse_min"] = raw["collapse_min"]
                if isinstance(raw.get("auto_collapse"), bool):
                    state["auto_collapse"] = raw["auto_collapse"]
                if raw.get("close_action") in ("quit", "tray"):
                    state["close_action"] = raw["close_action"]
                if isinstance(raw.get("snap"), bool):
                    state["snap"] = raw["snap"]
                if isinstance(raw.get("hide_taskbar"), bool):
                    state["hide_taskbar"] = raw["hide_taskbar"]
                if isinstance(raw.get("card_view"), bool):
                    state["card_view"] = raw["card_view"]
                if isinstance(raw.get("category_on"), bool):
                    state["category_on"] = raw["category_on"]
                if isinstance(raw.get("app_name"), str) and raw["app_name"].strip():
                    state["app_name"] = raw["app_name"].strip()[:16]
                try:
                    idx = int(raw.get("mini_preset", 1))
                    # -1 表示「用户自由缩放过、不匹配任何档位」
                    if -1 <= idx < len(MINI_PRESETS):
                        state["mini_preset"] = idx
                except Exception:
                    pass
                for k in ("mini", "full"):
                    if isinstance(raw.get(k), dict):
                        state[k].update({kk: vv for kk, vv in raw[k].items() if vv is not None})
    except Exception as exc:
        _log(f"load state failed: {exc}")

    # 老配置里两个开关可能都是 true（互斥规则之前存的），
    # 归一为只留一个：优先保留「最小化时收」，它更可控
    if state.get("collapse_min") and state.get("auto_collapse"):
        state["auto_collapse"] = False

    return state


def save_state(state: dict) -> None:
    _atomic_write_text(STATE_FILE, json.dumps(state, ensure_ascii=False, indent=2))


def _launch_command() -> str:
    """写进注册表的启动命令。打包后就是 exe 本身；开发态用 pythonw 跑 app.py。"""
    if getattr(sys, "frozen", False):
        return f'"{sys.executable}"'
    pyw = Path(sys.executable).with_name("pythonw.exe")
    runner = pyw if pyw.exists() else Path(sys.executable)
    entry = Path(__file__).resolve().parent / "app.py"
    return f'"{runner}" "{entry}"'


def is_autostart_enabled() -> bool:
    """读注册表判断是否已设置开机自启动。"""
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, AUTOSTART_KEY) as key:
            value, _type = winreg.QueryValueEx(key, AUTOSTART_NAME)
        return bool(str(value).strip())
    except Exception:
        return False


def write_autostart(enabled: bool) -> bool:
    """开启 / 关闭开机自启动。返回写入后的真实状态。"""
    # 测试用临时数据目录时不要动真实注册表
    if os.environ.get("XIXI_TODO_DATA_DIR") and not os.environ.get("XIXI_TODO_ALLOW_REG"):
        return is_autostart_enabled()
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, AUTOSTART_KEY, 0, winreg.KEY_SET_VALUE
        ) as key:
            if enabled:
                winreg.SetValueEx(
                    key, AUTOSTART_NAME, 0, winreg.REG_SZ, _launch_command()
                )
            else:
                try:
                    winreg.DeleteValue(key, AUTOSTART_NAME)
                except FileNotFoundError:
                    pass
        _log(f"autostart -> {bool(enabled)}")
        return bool(enabled)
    except Exception as exc:
        _log(f"set autostart failed: {exc}")
        return is_autostart_enabled()


def screen_dpi_scale(screen: Any) -> float:
    """指定显示器自己的 DPI 比例（双屏不同缩放时不能用系统 DPI 去除物理坐标）。"""
    if sys.platform != "win32":
        return 1.0
    try:
        x = int(getattr(screen, "x", 0))
        y = int(getattr(screen, "y", 0))
        w = int(getattr(screen, "width", 0))
        h = int(getattr(screen, "height", 0))
        pt = ctypes.wintypes.POINT(x + w // 2, y + h // 2)
        mon = ctypes.windll.user32.MonitorFromPoint(pt, 2)  # MONITOR_DEFAULTTONEAREST
        dpi_x = ctypes.c_uint()
        dpi_y = ctypes.c_uint()
        # MDT_EFFECTIVE_DPI = 0
        hr = ctypes.windll.shcore.GetDpiForMonitor(
            mon, 0, ctypes.byref(dpi_x), ctypes.byref(dpi_y)
        )
        if hr == 0 and dpi_x.value > 0:
            return dpi_x.value / 96.0
    except Exception:
        pass
    return dpi_scale()


def screen_work_area(screen: Any) -> tuple[int, int, int, int]:
    """屏幕工作区（扣除任务栏），统一为逻辑像素。

    webview.screens / frame 给的是物理像素，必须除以**该屏自己的** DPI 比例
    后再参与窗口坐标计算；双屏不同缩放时用系统 DPI 会让副屏坐标整片偏移。
    """
    scale = screen_dpi_scale(screen)
    sx = round(int(getattr(screen, "x", 0)) / scale)
    sy = round(int(getattr(screen, "y", 0)) / scale)
    sw = round(int(getattr(screen, "width", 1920)) / scale)
    sh = round(int(getattr(screen, "height", 1080)) / scale)
    frame = getattr(screen, "frame", None)
    if frame is not None:
        try:
            wx, wy = round(int(frame.X) / scale), round(int(frame.Y) / scale)
            ww, wh = round(int(frame.Width) / scale), round(int(frame.Height) / scale)
            if ww > 100 and wh > 100:
                return wx, wy, ww, wh
        except Exception:
            pass
    # 取不到工作区时按常见任务栏 48px 估算
    return sx, sy, sw, max(240, sh - 48)


def fit_window_size(w: int, h: int, mode: str, screen: Any | None = None) -> tuple[int, int]:
    """适配 720p / 1080p / 2K / 4K：按屏幕逻辑尺寸与工作区给出窗口尺寸。

    FULL_W/FULL_H 与 MINI_PRESETS 是按 1080p 设计的基准；pywebview 已按显示器
    DPI 自动做逻辑↔物理换算，这里统一在逻辑像素下分档：
      · 小屏（720p，工作区高 ≤760）：完整视图收进工作区，不盖任务栏
      · 标准（1080p）：保持设计尺寸
      · 大屏（2K/4K，工作区高 ≥1250 或宽 ≥2200）：适度放大，避免大屏上过小
    """
    if screen is None:
        try:
            screens = list(webview.screens)
            screen = screens[0] if screens else None
        except Exception:
            screen = None
    if screen is None:
        return int(w), int(h)

    _sx, _sy, aw, ah = screen_work_area(screen)
    aw, ah = max(320, aw), max(320, ah)
    margin = 24
    bw, bh = int(w), int(h)

    small = ah <= 760
    large = (aw >= 2200 or ah >= 1250)
    if mode == "mini":
        if small:
            scale = min(1.0, (ah - 60) / 560.0)
            bw, bh = int(bw * scale), int(bh * scale)
        elif large:
            scale = min(1.25, max(1.0, min(aw / 1920.0, ah / 1080.0)))
            bw, bh = int(bw * scale), int(bh * scale)
        bw = max(280, min(bw, aw - margin))
        bh = max(360, min(bh, ah - margin))
    else:
        if small:
            bw = min(bw, aw - margin)
            bh = min(bh, ah - margin)
        elif large:
            scale = min(1.35, max(1.0, min(aw / 1920.0, ah / 1080.0)))
            bw = max(FULL_W, min(int(FULL_W * scale), int(aw * 0.70), 1440))
            bh = max(FULL_H, min(int(FULL_H * scale), int(ah * 0.72), 960))
        else:
            bw = min(bw, aw - margin)
            bh = min(bh, ah - margin)
    return max(240, bw), max(240, bh)


def clamp_to_screen(x: int, y: int, w: int, h: int, margin: int = 8) -> tuple[int, int]:
    """把窗口位置收进「它所在那块屏幕」的可见范围。

    从右下角的小卡片切到 1080x720 的完整视图时，按原位置展开会有一半跑到屏幕外，
    所以每次切换都要按新尺寸重新钳制。

    必须按窗口所在屏幕（_screen_for）算，不能只看 screens[0]：
    副屏放在主屏左边时 x 是负数，用主屏边界钳制会把窗口直接拽回主屏，
    用户只会觉得「一切换模式窗口就自己跳走了」。
    """
    try:
        sx, sy, sw, sh = _screen_for(x, y, w, h)
        # 优先按工作区（扣任务栏）钳制，避免 720p 上窗口压住任务栏
        for scr in getattr(webview, "screens", []):
            if logical_screen(scr) == (sx, sy, sw, sh):
                sx, sy, sw, sh = screen_work_area(scr)
                break
    except Exception:
        return x, y

    # 窗口比屏幕还大时，贴左上角
    max_x = sx + sw - w - margin
    max_y = sy + sh - h - margin
    if max_x < sx + margin:
        max_x = sx + margin
    if max_y < sy + margin:
        max_y = sy + margin

    x = max(sx + margin, min(int(x), max_x))
    y = max(sy + margin, min(int(y), max_y))
    return x, y


def centered_position(w: int, h: int) -> tuple[int, int]:
    try:
        sx, sy, sw, sh = screen_work_area(webview.screens[0])
        return sx + max(0, (sw - w) // 2), sy + max(0, (sh - h) // 2)
    except Exception:
        return 100, 100


# --------------------------------------------------------------------------
# 窗口形状 / 贴边 / 尺寸（Win32）
# --------------------------------------------------------------------------
# 说明：pywebview 的 transparent=True 在 WebView2 上并没有真正让窗口透明，
# 窗口底色仍是不透明的浅灰，导致「卡片四周有一圈白边」。
# 这里改用 SetWindowRgn 直接把窗口裁成圆角，卡片铺满窗口，白边彻底消失。

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
dwmapi = ctypes.windll.dwmapi


def dpi_scale(hwnd: int = 0) -> float:
    """物理像素 / 逻辑像素 比例（2K 屏 150% 缩放 = 1.5）。

    pywebview winforms 的 API（win.x/y、resize、move）全部按**逻辑像素**收发，
    内部再乘 GetDpiForWindow/96 转成物理像素；而 webview.screens 与 Win32
    GetWindowRect 给的是**物理像素**。全工程统一换算到逻辑像素后才能一致。
    """
    if sys.platform != "win32":
        return 1.0
    try:
        if hwnd:
            d = int(user32.GetDpiForWindow(ctypes.c_void_p(hwnd)))
            if d > 0:
                return d / 96.0
    except Exception:
        pass
    try:
        d = int(user32.GetDpiForSystem())
        if d > 0:
            return d / 96.0
    except Exception:
        pass
    try:
        hdc = user32.GetDC(0)
        d = int(gdi32.GetDeviceCaps(hdc, 88))  # LOGPIXELSX
        user32.ReleaseDC(0, hdc)
        if d > 0:
            return d / 96.0
    except Exception:
        pass
    return 1.0


def logical_screen(screen: Any) -> tuple[int, int, int, int]:
    """把 pywebview screen 的物理矩形按该屏 DPI 换算成逻辑像素 (x, y, w, h)。"""
    scale = screen_dpi_scale(screen)
    return (
        round(int(getattr(screen, "x", 0)) / scale),
        round(int(getattr(screen, "y", 0)) / scale),
        round(int(getattr(screen, "width", 1920)) / scale),
        round(int(getattr(screen, "height", 1080)) / scale),
    )

# Windows 11 原生圆角（DWM 绘制，带抗锯齿与系统投影）
DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWA_BORDER_COLOR = 34
DWMWCP_ROUND = 2
# 圆角处系统会画一条 1px 边线，默认中灰偏重；换成与玻璃相称的浅色。
# COLORREF 是 0x00BBGGRR 顺序：#E2E7F5
DWM_BORDER_COLOR = (245 << 16) | (231 << 8) | 226


class _RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


_EnumProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)


def _find_hwnd_by_title(title: str) -> int:
    hits: list[int] = []

    def _cb(hwnd, _lparam):
        try:
            if not user32.IsWindowVisible(hwnd):
                return True
            n = user32.GetWindowTextLengthW(hwnd)
            if n == 0:
                return True
            buf = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, buf, n + 1)
            if buf.value == title:
                hits.append(hwnd)
        except Exception:
            pass
        return True

    try:
        user32.EnumWindows(_EnumProc(_cb), 0)
    except Exception:
        pass
    return hits[0] if hits else 0


def _hwnd_of(win) -> int:
    """尽量拿到窗口句柄：优先用 pywebview 的原生句柄，失败则按标题查找。"""
    try:
        native = getattr(win, "native", None)
        if native is not None and hasattr(native, "Handle"):
            return int(native.Handle.ToInt32())
    except Exception:
        pass
    try:
        return _find_hwnd_by_title(win.title)
    except Exception:
        return 0


def _screen_for(x: int, y: int, w: int, h: int) -> tuple[int, int, int, int]:
    """窗口落在哪块屏幕上（返回该屏幕的 x, y, width, height）。

    pywebview.screens[0] 永远是主屏，副屏上贴边会算错、收起来还会跳回主屏。
    """
    best = None
    best_area = -1
    try:
        for scr in webview.screens:
            sx, sy, sw, sh = logical_screen(scr)
            ox = max(0, min(x + w, sx + sw) - max(x, sx))
            oy = max(0, min(y + h, sy + sh) - max(y, sy))
            area = ox * oy
            if area > best_area:
                best_area = area
                best = (sx, sy, sw, sh)
    except Exception as exc:
        _log(f"screen lookup failed: {exc}")
    if best is None:
        try:
            best = logical_screen(webview.screens[0])
        except Exception:
            best = (0, 0, 1920, 1080)
    return best


def _window_rect_physical(hwnd: int) -> tuple[int, int, int, int]:
    """Win32 原始窗口矩形（物理像素）。"""
    r = _RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return r.left, r.top, r.right - r.left, r.bottom - r.top


def _window_rect(hwnd: int) -> tuple[int, int, int, int]:
    """窗口矩形，统一为逻辑像素（与 pywebview 的 win.x/y/move/resize 一致）。"""
    x, y, w, h = _window_rect_physical(hwnd)
    scale = dpi_scale(hwnd)
    return round(x / scale), round(y / scale), round(w / scale), round(h / scale)


def rect_visible_on_any_screen(x: int, y: int, w: int, h: int) -> bool:
    """恢复的窗口矩形是否与任一显示器相交（逻辑像素）。"""
    try:
        for scr in webview.screens:
            sx, sy, sw, sh = logical_screen(scr)
            # 贴边收起条只有 20 逻辑像素宽，阈值不能大于它
            if min(x + w, sx + sw) - max(x, sx) > 2 and min(y + h, sy + sh) - max(y, sy) > 2:
                return True
    except Exception:
        return True
    return False


def apply_round_region(win, radius: int = 22) -> bool:
    """把窗口裁成圆角矩形。成功返回 True。

    SetWindowRgn 之后系统接管区域对象，不再需要（也不能）DeleteObject。

    注意：窗口区域是二值遮罩，没有抗锯齿，22px 圆角用它会看出一格格的阶梯。
    所以正常情况下走 shape_window() 的 DWM 路径，这里只作为系统不支持时的兜底。
    """
    hwnd = _hwnd_of(win)
    if not hwnd:
        return False
    try:
        _x, _y, w, h = _window_rect_physical(hwnd)
        if w <= 0 or h <= 0:
            return False
        # SetWindowRgn 用物理像素，圆角半径按 DPI 同比放大
        r = round(radius * dpi_scale(hwnd))
        rgn = gdi32.CreateRoundRectRgn(0, 0, w + 1, h + 1, r * 2, r * 2)
        if not rgn:
            return False
        user32.SetWindowRgn(hwnd, rgn, True)
        return True
    except Exception as exc:
        _log(f"round region failed: {exc}")
        return False


def shape_window(win, radius: int = 22) -> str:
    """把窗口做成圆角卡片，返回实际使用的方式（dwm / region / none）。

    优先用 Windows 11 的 DWM 圆角：由系统合成器绘制，边缘抗锯齿、带投影。
    老系统或调用失败时才退回 SetWindowRgn（会有锯齿，但至少是圆角）。
    """
    hwnd = _hwnd_of(win)
    if not hwnd:
        return "none"

    # 先清掉历史区域，避免和 DWM 圆角叠加出双重裁切
    try:
        user32.SetWindowRgn(hwnd, None, True)
    except Exception:
        pass

    try:
        val = ctypes.c_int(DWMWCP_ROUND)
        rc = dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ctypes.byref(val), ctypes.sizeof(val)
        )
        if rc == 0:
            # 顺手把边线调淡，避免圆角处出现一道突兀的灰色发丝线
            try:
                bcol = ctypes.c_uint(DWM_BORDER_COLOR)
                dwmapi.DwmSetWindowAttribute(
                    hwnd, DWMWA_BORDER_COLOR, ctypes.byref(bcol), ctypes.sizeof(bcol)
                )
            except Exception:
                pass
            return "dwm"
        _log(f"DwmSetWindowAttribute rc={rc}, fallback to region")
    except Exception as exc:
        _log(f"dwm round failed: {exc}")

    return "region" if apply_round_region(win, radius) else "none"


# --------------------------------------------------------------------------
# 纯 Win32 窗口控制
# --------------------------------------------------------------------------
# 教训（血泪）：pywebview 的 Window.on_top / set_title / minimize / destroy
# 最终都会碰 WinForms 对象。而 js_api 回调运行在一个**新建的工作线程**上，
# 此时 UI 线程正卡在 threading.Thread.start() 里等新线程就绪，无法处理
# 跨线程 Invoke / 窗口消息 —— 两边互等，整个界面永久卡死。
#
# 实测调用栈（点一下置顶就死）：
#   js_api 线程 → window.on_top setter → winforms.set_on_top → i.TopMost
#   主线程     → js_bridge_call → Thread.start() → _started.wait()
#
# 所以：凡是 js_api 里要动的窗口属性，一律走 user32，不碰 pywebview 的
# Python 属性，也不碰 .NET。
# --------------------------------------------------------------------------

SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOACTIVATE = 0x0010
HWND_TOPMOST = -1
HWND_NOTOPMOST = -2
SW_MINIMIZE = 6
SW_SHOW = 5
SW_HIDE = 0
SW_RESTORE = 9
WM_CLOSE = 0x0010

# 注意：绝不能在 ctypes.windll.user32 上设 argtypes。
# pywebview 自己的 winforms 后端也用同一个 DLL 对象调 SetWindowPos，
# 它习惯传 None 表示「不改这一项」；一旦被我们钉死成 c_int，它当场抛
# ArgumentError，窗口 move / resize 全线失效。
# 所以这里开一个独立的 WinDLL 实例，只给本文件这几个函数用。
_u32 = ctypes.WinDLL("user32", use_last_error=True)
_u32.SetWindowPos.argtypes = [
    ctypes.c_void_p, ctypes.c_void_p,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint,
]
_u32.SetWindowPos.restype = ctypes.c_bool
_u32.SetWindowTextW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p]
_u32.SetWindowTextW.restype = ctypes.c_bool
_u32.ShowWindow.argtypes = [ctypes.c_void_p, ctypes.c_int]
_u32.ShowWindow.restype = ctypes.c_bool
_u32.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
_u32.PostMessageW.restype = ctypes.c_bool
_u32.SetForegroundWindow.argtypes = [ctypes.c_void_p]
_u32.GetWindowLongW.argtypes = [ctypes.c_void_p, ctypes.c_int]
_u32.GetWindowLongW.restype = ctypes.c_long
_u32.SetWindowLongW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_long]
_u32.SetWindowLongW.restype = ctypes.c_long
_u32.SetLayeredWindowAttributes.argtypes = [
    ctypes.c_void_p, ctypes.c_uint, ctypes.c_ubyte, ctypes.c_uint,
]
_u32.SetLayeredWindowAttributes.restype = ctypes.c_bool


# --------------------------------------------------------------------------
# 真透明窗口（色键打洞）
# --------------------------------------------------------------------------
# 背景：WebView2 自己可以被设成透明（create_window(transparent=True)），
# 但 WinForms 窗体底下还压着一层不透明底色，所以以前只能看到一圈浅灰白边，
# 永远透不出桌面 —— 这也是「卡片浓度」调到 0% 还是灰白的原因。
#
# 实测可行：把窗体底色设成 UI 里绝不会出现的颜色，再用 LWA_COLORKEY 抠掉。
# 抠完之后 WebView2 的半透明像素是跟桌面直接合成的 ——
# 卡片能看见壁纸，卡片上的文字仍是实心的黑，不受任何透明度影响。
#
# 键色挑 (255,254,255)：跟卡片白只差 1，圆角抗锯齿的混合像素落在近白，
# 视觉上就是一圈极淡的描边，不会出现品红/绿色毛边。
COLORKEY_RGB = (255, 254, 255)
_COLORKEY = COLORKEY_RGB[0] | (COLORKEY_RGB[1] << 8) | (COLORKEY_RGB[2] << 16)
GWL_EXSTYLE = -20
WS_EX_LAYERED = 0x00080000
LWA_COLORKEY = 0x1


def enable_colorkey(win) -> bool:
    """【不要启用】色键打洞式透明。

    视觉上确实能让桌面透出来（实测 corner 像素就是桌面色），代价是分层窗口
    的命中测试不再包含 WebView2 的内容——整个窗口点不动，按钮、拖拽、滚动全废。
    WindowFromPoint 在任意点都返回桌面就是证据。留着当存档，别接回去。
    

    必须在 UI 线程调用（Shown 事件里）——窗体底色是 WinForms 属性，
    从别的线程改会走 Control.Invoke，撞上正在等锁的 UI 线程就是死锁。
    """
    hwnd = _hwnd_of(win)
    if not hwnd:
        _log("colorkey: no hwnd")
        return False

    try:
        native = getattr(win, "native", None)
        if native is not None:
            from System.Drawing import Color  # type: ignore

            native.BackColor = Color.FromArgb(*COLORKEY_RGB)
    except Exception as exc:
        _log(f"colorkey backcolor failed: {exc}")

    try:
        ex = _u32.GetWindowLongW(ctypes.c_void_p(hwnd), GWL_EXSTYLE)
        _u32.SetWindowLongW(ctypes.c_void_p(hwnd), GWL_EXSTYLE, ex | WS_EX_LAYERED)
        ok = _u32.SetLayeredWindowAttributes(
            ctypes.c_void_p(hwnd), _COLORKEY, 0, LWA_COLORKEY
        )
        _log(f"colorkey enabled={bool(ok)} hwnd={hwnd}")
        return bool(ok)
    except Exception as exc:
        _log(f"colorkey layered failed: {exc}")
        return False


# ★2026-12-16 不在 Windows 任务栏显示窗口按钮（只在托盘）。
# WS_EX_TOOLWINDOW = 工具窗口，系统不进任务栏/Alt-Tab；
# WS_EX_APPWINDOW  = 强制进任务栏，必须清掉，否则 TOOLWINDOW 会被它顶回去。
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000


def hide_from_taskbar(hwnd: int, hide: bool = True) -> bool:
    """把窗口从任务栏藏起来（只在托盘显示），或恢复显示。"""
    if not hwnd:
        return False
    try:
        ex = _u32.GetWindowLongW(ctypes.c_void_p(hwnd), GWL_EXSTYLE)
        # GetWindowLongW 失败返回 0，别把它当成合法样式去改写
        if not ex:
            _log("hide_from_taskbar: GetWindowLongW failed")
            return False
        if hide:
            new = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
        else:
            new = (ex & ~WS_EX_TOOLWINDOW) | WS_EX_APPWINDOW
        if new == ex:
            return True
        _u32.SetWindowLongW(ctypes.c_void_p(hwnd), GWL_EXSTYLE, new)
        _log(f"hide_from_taskbar -> {hide} ex {hex(ex & 0xFFFFFFFF)} -> {hex(new & 0xFFFFFFFF)}")
        return True
    except Exception as exc:
        _log(f"hide_from_taskbar failed: {exc}")
        return False


def win_set_topmost(hwnd: int, on_top: bool) -> bool:
    """置顶 / 取消置顶（不改 Z 序以外的东西）。"""
    if not hwnd:
        return False
    try:
        after = HWND_TOPMOST if on_top else HWND_NOTOPMOST
        ok = _u32.SetWindowPos(
            ctypes.c_void_p(hwnd), ctypes.c_void_p(after),
            0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        )
        _log(f"topmost -> {on_top} ok={bool(ok)}")
        return bool(ok)
    except Exception as exc:
        _log(f"set topmost failed: {exc}")
        return False


def win_set_title(hwnd: int, title: str) -> bool:
    if not hwnd:
        return False
    try:
        return bool(_u32.SetWindowTextW(ctypes.c_void_p(hwnd), title))
    except Exception as exc:
        _log(f"set title failed: {exc}")
        return False


def win_minimize(hwnd: int) -> bool:
    if not hwnd:
        return False
    try:
        return bool(_u32.ShowWindow(ctypes.c_void_p(hwnd), SW_MINIMIZE))
    except Exception as exc:
        _log(f"minimize failed: {exc}")
        return False


def win_show(hwnd: int, restore: bool = True) -> bool:
    """从托盘 / 最小化恢复。"""
    if not hwnd:
        return False
    try:
        _u32.ShowWindow(ctypes.c_void_p(hwnd), SW_RESTORE if restore else SW_SHOW)
        _u32.SetForegroundWindow(ctypes.c_void_p(hwnd))
        return True
    except Exception as exc:
        _log(f"show failed: {exc}")
        return False


def win_request_close(hwnd: int) -> bool:
    """异步请求关窗。

    用 PostMessage 而不是 win.destroy()：后者是同步 Invoke，
    在 js_api 线程里会把界面顶死；PostMessage 只是投递消息，立即返回。
    """
    if not hwnd:
        return False
    try:
        return bool(_u32.PostMessageW(ctypes.c_void_p(hwnd), WM_CLOSE, None, None))
    except Exception as exc:
        _log(f"request close failed: {exc}")
        return False


def snap_window_to_edge(win, enabled: bool = True) -> tuple[int, int] | None:
    """靠近屏幕边缘时自动吸附。返回吸附后的坐标，未吸附返回 None。"""
    if not enabled:
        return None
    hwnd = _hwnd_of(win)
    if not hwnd:
        return None
    try:
        x, y, w, h = _window_rect(hwnd)
        # 多屏：必须用窗口实际所在的那块屏，否则在副屏上贴边会吸到主屏的边上
        sx, sy, sw, sh = _screen_for(x, y, w, h)

        nx, ny = x, y
        if abs(x - sx) <= EDGE_SNAP_PX:
            nx = sx
        elif abs((sx + sw) - (x + w)) <= EDGE_SNAP_PX:
            nx = sx + sw - w
        if abs(y - sy) <= EDGE_SNAP_PX:
            ny = sy
        elif abs((sy + sh) - (y + h)) <= EDGE_SNAP_PX:
            ny = sy + sh - h

        if (nx, ny) != (x, y):
            win.move(nx, ny)
            return nx, ny
        return None
    except Exception as exc:
        _log(f"snap failed: {exc}")
        return None


# --------------------------------------------------------------------------
# 单实例锁（避免双开导致数据互相覆盖）
# --------------------------------------------------------------------------

_lock_handle = None


def acquire_single_instance_lock() -> bool:
    """尝试取得单实例锁。

    放在函数里而不是模块顶层：这样测试代码 import app 时不会被锁挡住，
    只有真正启动应用（main）才加锁。
    返回 False 表示已有实例在运行。
    """
    global _lock_handle
    try:
        import msvcrt

        lock_file = _data_dir() / "app.lock"
        _lock_handle = open(lock_file, "a+b")
        try:
            msvcrt.locking(_lock_handle.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False
    except Exception:
        _lock_handle = None
        return True  # 非 Windows 或不支持时放行


# --------------------------------------------------------------------------
# JS API（暴露给前端）
# --------------------------------------------------------------------------


class Api:
    def __init__(
        self,
        store: Store,
        window_holder: dict,
        state: dict | None = None,
    ) -> None:
        self.store = store
        self.window_holder = window_holder
        self.state = state if state is not None else load_state()
        # 前端拖动期间为 True，用来抑制自动贴边
        self._dragging = False
        # 程序化改几何（展开/换尺寸/切模式）后的冷却截止时间。
        # 这些操作也会触发 moved 事件，不拦的话刚展开就被吸回屏幕边。
        self._suppress_snap_until = 0.0
        self._tray = None
        # 启动后的静默期：on_shown 的 resize/move 也会触发 moved，
        # 不拦的话应用一启动就吸到边、又自动收成小条。
        self._quiet_until = 0.0
        # 只有用户真的拖动过，才做「贴边自动收起」；
        # 程序自己挪窗口（切模式、展开）不算。
        self._user_dragged = False
        # 应用内更新的下载状态（前端轮询这个）
        self._dl = {"state": "idle", "received": 0, "total": 0,
                    "error": "", "path": "", "source": ""}
        # WebDAV 同步：改数据后防抖推云端；启动时拉一次
        self._sync_cfg = webdav_sync.load_config(self.store.path.parent)
        self._push_timer: threading.Timer | None = None
        self._cat_push_timer: threading.Timer | None = None
        self._sync_lock = threading.Lock()
        # 同一时刻只允许一个网络操作：连点「拉取/上传」时后来的直接排队等，
        # 否则两个请求各写各的，旧数据会把新数据覆盖掉。
        self._net_lock = threading.Lock()
        # 最近一次同步结果，前端设置页显示。不能只写日志 —— 自动推送失败
        # 用户完全看不到，还以为已经上传了。
        self._sync_state = {
            "state": "idle",      # idle / pushing / pulling / ok / error
            "msg": "",
            "at": 0,
            "count": 0,
        }

    # ---------- 数据 ----------

    def load_todos(self) -> str:
        """返回 JSON 字符串。前端通过 pywebview.api.load_todos() 调用。"""
        return json.dumps(self.store.load(), ensure_ascii=False)

    def save_todos(self, payload: str) -> bool:
        """保存待办列表。payload 为 JSON 字符串。"""
        try:
            items = json.loads(payload)
        except Exception as exc:
            _log(f"save_todos parse failed: {exc}")
            return False
        if not isinstance(items, list):
            return False
        ok = self.store.save(items)
        if ok:
            # 记下改动时间，供手机端判断谁更新；并防抖推云端
            webdav_sync.write_meta(self.store.path.parent, int(time.time() * 1000))
            self._schedule_push()
        return ok

    # ---------- 分类定义（本地持久化，随 WebDAV 同步） ----------

    def _categories_path(self) -> Path:
        return self.store.path.parent / "categories.json"

    def _load_categories(self) -> list[dict[str, str]]:
        p = self._categories_path()
        if not p.exists():
            return [dict(c) for c in DEFAULT_CATEGORIES]
        try:
            return normalize_categories(json.loads(p.read_text(encoding="utf-8")))
        except Exception:
            return [dict(c) for c in DEFAULT_CATEGORIES]

    def load_categories(self) -> str:
        """返回分类定义 JSON 数组，与手机端 Categories.DEFAULT 同构。"""
        return json.dumps(self._load_categories(), ensure_ascii=False)

    def save_categories(self, payload: str) -> bool:
        """保存分类定义并记本地时间戳，防抖同步到云端。"""
        try:
            raw = json.loads(payload)
        except Exception as exc:
            _log(f"save_categories parse failed: {exc}")
            return False
        if not isinstance(raw, list):
            return False
        cats = normalize_categories(raw)
        p = self._categories_path()
        tmp = p.with_name(f"categories.json.{time.time_ns()}.tmp")
        tmp.write_text(json.dumps(cats, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(p)
        webdav_sync.write_cat_meta(self.store.path.parent, int(time.time() * 1000))
        self._schedule_cat_push()
        return True

    # ---------- WebDAV 同步（与手机端 todo-android 互通） ----------

    def _set_sync_state(self, state: str, msg: str = "", count: int | None = None) -> None:
        self._sync_state["state"] = state
        self._sync_state["msg"] = msg
        self._sync_state["at"] = int(time.time() * 1000)
        if count is not None:
            self._sync_state["count"] = count

    def get_sync_state(self) -> str:
        """前端轮询：同步中 / 成功 / 失败都要能看见。"""
        st = dict(self._sync_state)
        st["ready"] = self._sync_cfg.ready
        st["localAt"] = webdav_sync.read_meta(self.store.path.parent)
        return json.dumps(st, ensure_ascii=False)

    def _cancel_timer(self, attr: str) -> None:
        with self._sync_lock:
            timer = getattr(self, attr)
            setattr(self, attr, None)
        if timer is not None:
            try:
                timer.cancel()
            except Exception:
                pass

    def _schedule_push(self) -> None:
        """数据变了就防抖 2 秒推一次，连续操作只推最后一次。"""
        if not self._sync_cfg.ready:
            return
        with self._sync_lock:
            if self._push_timer is not None:
                self._push_timer.cancel()
            self._push_timer = threading.Timer(2.0, self._do_push)
            self._push_timer.daemon = True
            self._push_timer.start()

    def _schedule_cat_push(self) -> None:
        """分类定义单独防抖（与 todos.json 各自时间戳、互不覆盖）。"""
        if not self._sync_cfg.ready:
            return
        with self._sync_lock:
            if self._cat_push_timer is not None:
                self._cat_push_timer.cancel()
            self._cat_push_timer = threading.Timer(2.0, self._do_cat_push)
            self._cat_push_timer.daemon = True
            self._cat_push_timer.start()

    def flush_sync(self, wait: float = 2.0) -> None:
        """关窗前把防抖中的推送立刻做完，否则最后 2 秒的改动永远上不了云。

        在独立线程里做：网络不通时不能把关闭按钮卡死。最多等 wait 秒，
        没推完也放行（定时器已取消，不会有半途的重复推送）。
        """
        self._cancel_timer("_push_timer")
        self._cancel_timer("_cat_push_timer")
        if not self._sync_cfg.ready:
            return
        t = threading.Thread(target=self._flush_push_both, daemon=True)
        t.start()
        t.join(timeout=wait)

    def _flush_push_both(self) -> None:
        # _do_push 已包含分类定义同步，不再重复一次网络往返
        self._do_push()

    def _apply_cloud_cats(self, cats: list[dict[str, str]], ts: int) -> tuple[bool, str, bool]:
        """把云端分类落到本地；相同内容且时间戳相同则跳过。"""
        data_dir = self.store.path.parent
        if self._load_categories() == cats and webdav_sync.read_cat_meta(data_dir) == ts:
            return True, "分类已是最新", False
        p = self._categories_path()
        tmp = p.with_name(f"categories.json.{time.time_ns()}.tmp")
        tmp.write_text(json.dumps(cats, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(p)
        webdav_sync.write_cat_meta(data_dir, ts)
        return True, "分类已同步", True

    def _sync_categories_once(self, cfg: Any, force: bool = False) -> tuple[bool, str, bool]:
        """分类定义按「谁新用谁」同步。返回 (ok, msg, 本地分类是否变化)。须在 _net_lock 内调用。

        force=True 仅用于用户手动「从云端下载」：用云端覆盖本地；
        云端没有分类文件时退化为把本地推上云（绝不清空本地分类）。
        """
        data_dir = self.store.path.parent
        local_ts = webdav_sync.read_cat_meta(data_dir)
        local_cats = self._load_categories()
        cloud, remote_ts, msg = webdav_sync.pull_categories(cfg)

        def push_local(ts: int) -> tuple[bool, str, bool]:
            if webdav_sync.read_cat_meta(data_dir) > ts:
                return True, "分类已是最新", False
            content = json.dumps(local_cats, ensure_ascii=False, indent=2)
            ok, m = webdav_sync.push_categories(cfg, content, ts)
            if ok and webdav_sync.read_cat_meta(data_dir) <= ts:
                webdav_sync.write_cat_meta(data_dir, ts)
            return ok, m, False

        if cloud is None:
            if "配置不完整" in msg:
                return False, msg, False
            # 云端还没有分类文件：把本地（默认或已改过的）推上去
            return push_local(local_ts or int(time.time() * 1000))
        try:
            remote_cats = normalize_categories(json.loads(cloud))
        except Exception as exc:
            return False, f"云端分类格式错误: {exc}", False

        if force:
            return self._apply_cloud_cats(remote_cats, remote_ts or int(time.time() * 1000))
        if remote_ts <= 0:
            # 云端分类没有 meta：本地改过就本地新，否则用云端
            return push_local(local_ts) if local_ts > 0 else self._apply_cloud_cats(
                remote_cats, int(time.time() * 1000))
        if remote_ts <= local_ts:
            return push_local(local_ts) if local_ts > remote_ts else (True, "分类已是最新", False)
        return self._apply_cloud_cats(remote_cats, remote_ts)

    def _do_cat_push(self) -> tuple[bool, str]:
        cfg = self._sync_cfg
        if not cfg.ready:
            return False, "同步配置不完整"
        with self._net_lock:
            ok, msg, changed = self._sync_categories_once(cfg)
            if changed:
                self._sync_state["catChanged"] = True
            return ok, msg

    def _do_push(self) -> tuple[bool, str]:
        """真的推一次。成功失败都记状态，不再只写日志；同时按需同步分类定义。"""
        cfg = self._sync_cfg
        if not cfg.ready:
            return False, "同步配置不完整"
        # net_lock 保证同一时刻只有一个网络操作
        with self._net_lock:
            self._set_sync_state("pushing", "正在上传…")
            self._sync_state["catChanged"] = False
            try:
                items = self.store.load()
                content = json.dumps(items, ensure_ascii=False, indent=2)
                now = int(time.time() * 1000)
                # ★记录本次推送对应的 meta：上传期间用户可能又改了数据（save_todos 写新 meta），
                #   若这时用旧的 now 覆盖，时间戳会回退 → 下次同步把新数据误判成旧的。
                meta_before = webdav_sync.read_meta(self.store.path.parent)
                ok, msg = webdav_sync.push(cfg, content, now)
                if ok:
                    # 只有 meta 仍是本次推送时的值才写，避免覆盖更新的时间戳
                    if webdav_sync.read_meta(self.store.path.parent) == meta_before:
                        webdav_sync.write_meta(self.store.path.parent, now)
                    webdav_sync.write_sync_base(
                        self.store.path.parent, now,
                        webdav_sync.content_hash(self.store.path.parent, webdav_sync.FILE_NAME),
                    )
                # 分类定义独立时间戳：按需推/拉，不让待办同步覆盖另一端更新的分类
                cat_ok, cat_msg, cat_changed = self._sync_categories_once(cfg)
                if cat_changed:
                    self._sync_state["catChanged"] = True
                if not cat_ok:
                    ok, msg = False, f"{msg}；分类同步失败：{cat_msg}"
                self._set_sync_state("ok" if ok else "error", msg, len(items))
                _log(f"webdav push: {ok} {msg}")
                return ok, msg
            except Exception as exc:
                self._set_sync_state("error", str(exc))
                _log(f"webdav push failed: {exc}")
                return False, str(exc)

    def get_sync_config(self) -> str:
        """返回同步配置。密码照原样回显给密码框（type=password，界面上仍是圆点）：
        2026-12-07 那版改成只回 hasPassword、框里留空，用户重装后以为账号密码全丢了 ——
        磁盘配置其实完好。看得见「有东西」比少回传一份明文更重要。
        """
        cfg = self._sync_cfg
        return json.dumps({
            "url": cfg.url, "user": cfg.user, "password": cfg.password,
            "hasPassword": bool(cfg.password),
            "ready": cfg.ready,
        }, ensure_ascii=False)

    def set_sync_config(self, payload: str) -> str:
        """先落盘配置，再测连接。网络临时不通也要能把配置存下来。"""
        try:
            d = json.loads(payload)
        except Exception as exc:
            return json.dumps({"ok": False, "msg": f"配置格式错误: {exc}"}, ensure_ascii=False)

        old = self._sync_cfg
        cfg = webdav_sync.SyncConfig(
            url=str(d.get("url", "")), user=str(d.get("user", "")),
            password=str(d.get("password", "")),
        )
        # 密码框留空 = 沿用已保存的密码（不然每次打开设置页都得重输一遍）
        if not cfg.password and old.password:
            cfg = webdav_sync.SyncConfig(url=cfg.url or old.url,
                                         user=cfg.user or old.user,
                                         password=old.password)

        # 无论能不能连上，先保存用户填的配置
        self._sync_cfg = cfg
        try:
            webdav_sync.save_config(self.store.path.parent, cfg)
        except Exception as exc:
            return json.dumps({"ok": False, "msg": f"配置写入失败: {exc}"}, ensure_ascii=False)

        if not cfg.ready:
            self._set_sync_state("idle", "配置不完整")
            return json.dumps({"ok": False, "msg": "配置已保存，但还缺地址/账号/应用密码"}, ensure_ascii=False)

        ok, msg = webdav_sync.test(cfg)
        self._set_sync_state("ok" if ok else "error", f"配置已保存；连接测试：{msg}")
        return json.dumps({"ok": ok, "msg": f"配置已保存；连接测试：{msg}"}, ensure_ascii=False)

    def sync_test(self) -> str:
        if not self._sync_cfg.ready:
            return json.dumps({"ok": False, "msg": "同步配置不完整"}, ensure_ascii=False)
        ok, msg = webdav_sync.test(self._sync_cfg)
        self._set_sync_state("ok" if ok else "error", msg)
        return json.dumps({"ok": ok, "msg": msg}, ensure_ascii=False)

    def _backup_before_overwrite(self) -> str:
        """云端要覆盖本地前，先留一份带时间戳的本地副本。"""
        src = self.store.path
        if not src.exists():
            return ""
        try:
            stamp = time.strftime("%Y%m%d-%H%M%S")
            dst = src.with_name(f"todos.json.before-sync-{stamp}")
            dst.write_bytes(src.read_bytes())
            _log(f"backup before sync -> {dst.name}")
            return str(dst)
        except Exception as exc:
            _log(f"backup before sync failed: {exc}")
            return ""

    def _sync_cats_result(self, force: bool = False) -> tuple[bool, bool]:
        """同步分类定义，返回 (是否成功, 本地分类是否变化)。须在 _net_lock 内调用。"""
        self._sync_state["catChanged"] = False
        try:
            cat_ok, cat_msg, cat_changed = self._sync_categories_once(self._sync_cfg, force)
            if cat_changed:
                self._sync_state["catChanged"] = True
            if not cat_ok:
                _log(f"webdav categories sync failed: {cat_msg}")
            return cat_ok, cat_changed
        except Exception as exc:
            _log(f"webdav categories sync error: {exc}")
            return False, False

    def sync_poll(self) -> str:
        """轻量轮询：只拉两个 meta 文件，时间戳无变化就不下载整份待办/分类。

        20 秒一次的自动检查原先每次都全量拉 4 个文件，挂着不动一小时要下几百次
        完整待办列表；现在无变更只有两个几百字节的请求。
        """
        cfg = self._sync_cfg
        if not cfg.ready:
            return json.dumps({"ok": False, "msg": "同步配置不完整", "changed": False},
                              ensure_ascii=False)
        try:
            todos_ts, cats_ts, msg = webdav_sync.poll_meta(cfg)
        except Exception as exc:
            return json.dumps({"ok": False, "msg": str(exc), "changed": False},
                              ensure_ascii=False)
        if msg != "ok":
            return json.dumps({"ok": False, "msg": msg, "changed": False}, ensure_ascii=False)
        data_dir = self.store.path.parent
        if todos_ts == webdav_sync.read_meta(data_dir) and cats_ts == webdav_sync.read_cat_meta(data_dir):
            return json.dumps({"ok": True, "msg": "已是最新", "changed": False, "poll": True},
                              ensure_ascii=False)
        return self.sync_pull("0")

    def sync_pull(self, force: str = "0") -> str:
        """从云端拉。
        · force=1（用户点「从云端下载」）：强制用云端覆盖本地，不再反推 ——
          手动点下载就是明确「我要云端数据」，时间戳反推会让按钮像没反应/反向同步。
        · force=0（自动同步口径）：谁新用谁，覆盖前备份。
        分类定义独立时间戳，同一次拉取中一并同步；返回 {ok,msg,changed,catChanged,count,backup}。
        """
        cfg = self._sync_cfg
        force_download = str(force).lower() in ("1", "true", "yes")
        if not cfg.ready:
            return json.dumps({"ok": False, "msg": "同步配置不完整", "changed": False,
                               "catChanged": False, "count": 0, "backup": ""}, ensure_ascii=False)
        if force_download:
            # 用户明确要云端覆盖本地：取消还在排队的防抖推送，避免刚下完又被旧快照推回去
            self._cancel_timer("_push_timer")
            self._cancel_timer("_cat_push_timer")

        with self._net_lock:
            self._set_sync_state("pulling", "正在从云端拉取…")
            content, remote_ts, msg = webdav_sync.pull(cfg)
            if content is None:
                # 云端还没有待办文件时，分类定义也该能独立上云（用户可能先改了分类）
                _, cat_changed = self._sync_cats_result(force_download)
                self._set_sync_state("error", msg)
                return json.dumps({"ok": False, "msg": msg, "changed": False,
                                   "catChanged": cat_changed, "count": 0, "backup": ""}, ensure_ascii=False)
            try:
                items = json.loads(content)
            except Exception as exc:
                self._set_sync_state("error", f"云端格式错误: {exc}")
                return json.dumps({"ok": False, "msg": f"云端格式错误: {exc}",
                                   "changed": False, "catChanged": False,
                                   "count": 0, "backup": ""}, ensure_ascii=False)
            if not isinstance(items, list):
                self._set_sync_state("error", "云端格式错误")
                return json.dumps({"ok": False, "msg": "云端格式错误", "changed": False,
                                   "catChanged": False, "count": 0, "backup": ""}, ensure_ascii=False)

            local_ts = webdav_sync.read_meta(self.store.path.parent)
            data_dir = self.store.path.parent
            # ★冲突保护：云端比上次同步新，且本地自上次同步后也被改过 → 双端同时修改。
            #   不静默覆盖任何一边，返回 conflict 让用户在界面上选「保留本地」或「采用云端」。
            if (not force_download and remote_ts and local_ts > 0 and remote_ts > local_ts):
                _base_ts, base_hash = webdav_sync.read_sync_base(data_dir)
                local_hash = webdav_sync.content_hash(data_dir, webdav_sync.FILE_NAME)
                if base_hash and local_hash and local_hash != base_hash:
                    backup = self._backup_before_overwrite()
                    msg = ("检测到手机与电脑同时修改，已暂停自动覆盖，本地数据完整保留"
                           + (f"（已备份：{Path(backup).name}）" if backup else ""))
                    self._set_sync_state("conflict", msg)
                    _log(f"webdav conflict: remote_ts={remote_ts} local_ts={local_ts}")
                    return json.dumps({
                        "ok": False, "conflict": True, "msg": msg, "changed": False,
                        "catChanged": False, "count": len(items), "backup": backup,
                    }, ensure_ascii=False)
            # ★两端时间戳一致 = 已经同步过了，不重复推待办；但分类定义有自己的时间戳，
            #   仍要同步一次（否则只改了分类时永远拉不到另一端的新分类）。
            if (not force_download and remote_ts and remote_ts == local_ts
                    and self.store.path.exists()):
                _, cat_changed = self._sync_cats_result(force_download)
                self._set_sync_state("ok", "已是最新", len(items))
                return json.dumps({"ok": True, "msg": "已是最新", "changed": False,
                                   "catChanged": cat_changed,
                                   "count": len(items), "backup": ""}, ensure_ascii=False)
            # ★保护本地数据：本地有文件但没 meta（老版本升级 / meta 丢失）时，
            #   绝不能让云端的空数据无声覆盖掉本地已有待办 —— 判本地新，反推上去。
            #   只有用户明确点「从云端下载」(force) 才允许覆盖。
            local_has_data = self.store.path.exists() and self.store.path.stat().st_size > 2
            local_unknown = local_ts == 0 and local_has_data and not force_download
            if not force_download and (
                (remote_ts and remote_ts <= local_ts and self.store.path.exists())
                or local_unknown
            ):
                # 本地更新：不覆盖，把本地推上去。这里不用 _do_push（会 Again 拿 net_lock 死锁）
                try:
                    now = int(time.time() * 1000)
                    payload = json.dumps(self.store.load(), ensure_ascii=False, indent=2)
                    ok, push_msg = webdav_sync.push(cfg, payload, now)
                    if ok:
                        webdav_sync.write_meta(self.store.path.parent, now)
                        webdav_sync.write_sync_base(
                            self.store.path.parent, now,
                            webdav_sync.content_hash(self.store.path.parent, webdav_sync.FILE_NAME),
                        )
                    _, cat_changed = self._sync_cats_result(False)
                    self._set_sync_state("ok" if ok else "error",
                                         "本地更新，已推到云端" if ok else f"反推失败：{push_msg}")
                    return json.dumps({
                        "ok": ok, "msg": "本地更新，已推到云端" if ok else f"反推失败：{push_msg}",
                        "changed": False, "catChanged": cat_changed,
                        "count": len(items), "backup": "",
                    }, ensure_ascii=False)
                except Exception as exc:
                    self._set_sync_state("error", str(exc))
                    return json.dumps({"ok": False, "msg": str(exc), "changed": False,
                                       "catChanged": False, "count": 0, "backup": ""}, ensure_ascii=False)

            backup = self._backup_before_overwrite()
            ok = self.store.save(items)
            if ok:
                ts = remote_ts or int(time.time() * 1000)
                webdav_sync.write_meta(self.store.path.parent, ts)
                webdav_sync.write_sync_base(
                    self.store.path.parent, ts,
                    webdav_sync.content_hash(self.store.path.parent, webdav_sync.FILE_NAME),
                )
            _, cat_changed = self._sync_cats_result(force_download)
            result_msg = (f"已从云端同步 {len(items)} 条" if ok else "写入本地失败")
            if backup and ok:
                result_msg += f"（覆盖前已备份：{Path(backup).name}）"
            self._set_sync_state("ok" if ok else "error", result_msg, len(items))
            _log(f"webdav pull: saved={ok} remote_ts={remote_ts} local_ts={local_ts}")
            return json.dumps({
                "ok": ok, "msg": result_msg, "changed": bool(ok),
                "catChanged": cat_changed, "count": len(items), "backup": backup,
            }, ensure_ascii=False)

    def sync_push(self) -> str:
        """手动推：取消防抖定时器，避免紧接着又推一次。"""
        self._cancel_timer("_push_timer")
        self._cancel_timer("_cat_push_timer")
        ok, msg = self._do_push()
        return json.dumps({
            "ok": ok, "msg": msg,
            "catChanged": bool(self._sync_state.get("catChanged")),
            "count": self._sync_state.get("count", 0),
        }, ensure_ascii=False)

    def notify(self, title: str, message: str) -> bool:
        """触发一条系统通知（用于到期提醒）。"""
        return _send_toast(title, message)

    # ---------- 版本 / 更新 ----------

    def get_version(self) -> str:
        return VERSION

    def open_url(self, url: str) -> bool:
        """用系统默认浏览器打开链接。

        WebView2 里 window.open 行为不可控，统一交给 Python 唤浏览器更可靠。
        """
        url = str(url or "").strip()
        if not url.lower().startswith(("http://", "https://")):
            return False
        try:
            import webbrowser

            webbrowser.open(url)
            _log(f"open url: {url}")
            return True
        except Exception as exc:
            _log(f"open_url failed: {exc}")
            return False

    # ---------- 应用内更新 ----------
    #
    # 不再让用户跳浏览器：直接在这里下载安装包、显示进度、下完就地安装。
    # 下载放后台线程做，前端每 300ms 取一次进度；装的时候先把自己退掉，
    # 否则安装包覆盖不了正在运行的 exe。

    UPDATE_MIN_BYTES = 5 * 1024 * 1024   # 小于这个数说明下到的是错误页

    def download_update(self, urls_json: str) -> str:
        """开始后台下载安装包。urls_json 可为地址数组，或 {urls, sha256}。"""
        if self._dl.get("state") == "downloading":
            return json.dumps({"ok": False, "error": "正在下载中"}, ensure_ascii=False)
        try:
            payload = json.loads(urls_json) if isinstance(urls_json, str) else urls_json
        except Exception:
            return json.dumps({"ok": False, "error": "参数错误"}, ensure_ascii=False)
        if isinstance(payload, dict):
            raw_urls = payload.get("urls") or []
            sha256 = str(payload.get("sha256") or "").strip().lower()
        else:
            raw_urls = list(payload or [])
            sha256 = ""
        urls = [str(u).strip() for u in raw_urls if str(u or "").strip().lower().startswith("http")]
        if not urls:
            return json.dumps({"ok": False, "error": "没有可用的下载地址"}, ensure_ascii=False)

        target = Path(tempfile.gettempdir()) / "xixi-todo-setup.exe"
        self._dl = {
            "state": "downloading", "received": 0, "total": 0,
            "error": "", "path": "", "source": "", "sha256": sha256,
        }
        t = threading.Thread(target=self._download_worker, args=(urls, target), daemon=True)
        t.start()
        return json.dumps({"ok": True}, ensure_ascii=False)

    def _pick_fastest(self, urls: list[str], ctx) -> list[str]:
        """并行探一下每个源，按实测速度排序，先下最快的那个。

        之前是固定顺序试，撞上慢镜像就只能干等。这里每个源只要 128KB
        样本，几秒钟就能排出快慢；探不出来的排后面兜底。
        """
        self._dl["phase"] = "probing"
        results: list[tuple[float, str]] = []
        lock = threading.Lock()

        def probe(u: str) -> None:
            try:
                t0 = time.time()
                req = urllib.request.Request(u, headers={
                    "User-Agent": f"xixi-todo/{VERSION}",
                    "Range": "bytes=0-131071",
                })
                with urllib.request.urlopen(req, timeout=5, context=ctx) as r:
                    chunk = r.read(131072)
                cost = max(0.001, time.time() - t0)
                if chunk:
                    with lock:
                        results.append((len(chunk) / cost, u))
            except Exception as exc:
                _log(f"probe failed: {u} -> {exc}")

        threads = [threading.Thread(target=probe, args=(u,), daemon=True) for u in urls]
        for t in threads:
            t.start()
        for t in threads:
            t.join(6)

        if not results:
            return urls
        results.sort(key=lambda x: x[0], reverse=True)
        ordered = [u for _speed, u in results]
        for u in urls:
            if u not in ordered:
                ordered.append(u)
        _log(f"fastest mirror: {ordered[0]} ({results[0][0] / 1024:.0f} KB/s)")
        self._dl["phase"] = "downloading"
        return ordered

    def _download_worker(self, urls: list[str], target: Path) -> None:
        # 严格校验证书链与域名，防止反代/镜像被中间人替换成恶意安装包
        ctx = ssl.create_default_context()
        expected_sha = str(self._dl.get("sha256") or "").strip().lower()
        if self._dl.get("state") != "downloading":
            return
        urls = self._pick_fastest(urls, ctx)
        last_err = "全部下载源都失败了"
        for url in urls:
            try:
                if self._dl.get("state") != "downloading":
                    return  # 用户中途取消
                _log(f"update download: {url}")
                req = urllib.request.Request(url, headers={"User-Agent": f"xixi-todo/{VERSION}"})
                with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
                    if getattr(resp, "status", 200) not in (200, 206):
                        raise IOError(f"HTTP {resp.status}")
                    total = int(resp.headers.get("Content-Length") or 0)
                    self._dl["total"] = total
                    self._dl["source"] = url
                    received = 0
                    tmp = target.with_suffix(".part")
                    with tmp.open("wb") as f:
                        while True:
                            if self._dl.get("state") != "downloading":
                                tmp.unlink(missing_ok=True)
                                return
                            chunk = resp.read(64 * 1024)
                            if not chunk:
                                break
                            f.write(chunk)
                            received += len(chunk)
                            self._dl["received"] = received

                size = tmp.stat().st_size
                if size < self.UPDATE_MIN_BYTES:
                    tmp.unlink(missing_ok=True)
                    raise IOError(f"文件不完整（{size} 字节）")
                if expected_sha:
                    h = hashlib.sha256()
                    with tmp.open("rb") as f:
                        for block in iter(lambda: f.read(1024 * 1024), b""):
                            h.update(block)
                    actual = h.hexdigest()
                    if actual != expected_sha:
                        tmp.unlink(missing_ok=True)
                        raise IOError("安装包 SHA-256 校验失败，已丢弃，请勿安装")
                tmp.replace(target)
                self._dl.update(state="done", path=str(target), received=size, total=size or received)
                _log(f"update downloaded: {target} ({size} bytes)")
                return
            except Exception as exc:
                last_err = str(exc)
                _log(f"update source failed: {url} -> {exc}")

        self._dl.update(state="error", error=last_err)

    def get_download_progress(self) -> str:
        dl = dict(self._dl)
        total = int(dl.get("total") or 0)
        received = int(dl.get("received") or 0)
        if total > 0:
            dl["percent"] = max(0, min(100, int(received * 100 / total)))
        elif dl.get("state") == "done":
            dl["percent"] = 100
        else:
            dl["percent"] = 0
        return json.dumps(dl, ensure_ascii=False)

    def cancel_download(self) -> bool:
        if self._dl.get("state") == "downloading":
            self._dl.update(state="idle", error="")
            _log("update download cancelled")
        return True

    def install_update(self) -> bool:
        """退出自己，然后静默覆盖安装，装完把新版本拉起来。

        正在运行的 exe 是锁着的，安装包直接写会失败，所以先起一个分离的
        cmd：等两秒（够本进程完全退出）→ 静默安装 → 重新打开应用。

        这里绝对不能把命令拆成 ["cmd", "/c", ...] 传进去：
        subprocess 会按 Windows 参数规则把内层引号转义成 \\"，
        而 cmd.exe 不认反斜杠转义，会把 \\ 当成独立参数，
        start 于是去打开一个叫「\\」的文件，弹出「Windows 找不到 '\' 文件」。
        传一整个字符串才是原样交给 CreateProcess。
        """
        path = str(self._dl.get("path") or "")
        if not path or not Path(path).exists():
            _log("install_update: no installer")
            return False
        try:
            DETACHED_PROCESS = 0x00000008
            CREATE_NEW_PROCESS_GROUP = 0x00000200
            parts = [
                "ping -n 3 127.0.0.1 >nul",
                f'start "" /wait "{path}" /SILENT /CLOSEAPPLICATIONS',
            ]
            # 装完把自己重新拉起来（只有打包后才这么做，开发态没意义）
            if getattr(sys, "frozen", False):
                parts.append(f'start "" "{sys.executable}"')
            cmd = "cmd /c " + " & ".join(parts)
            subprocess.Popen(
                cmd,
                creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
                close_fds=True,
            )
            _log(f"install_update: launching {path}")
        except Exception as exc:
            _log(f"install_update failed: {exc}")
            # 兜底：至少把安装程序界面弹出来，用户能自己点下一步
            try:
                os.startfile(path)
                _log("install_update: fallback to shell open")
            except Exception as exc2:
                _log(f"install_update fallback failed: {exc2}")
                return False

        # 给自己留一点点时间把返回值送到前端，再关窗
        threading.Timer(0.4, self.quit_app).start()
        return True

    # ---------- 备份 ----------

    def export_backup(self, payload: str) -> str:
        """弹出保存对话框，把 payload 写入用户选择的位置。返回文件路径或空串。"""
        win = self._win()
        if win is None:
            return ""
        try:
            default_name = "待办备份-" + time.strftime("%Y%m%d-%H%M") + ".json"
            result = win.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename=default_name,
                file_types=("JSON 备份 (*.json)",),
            )
            if not result:
                return ""
            target = result[0] if isinstance(result, (list, tuple)) else result
            Path(target).write_text(payload, encoding="utf-8")
            _log(f"backup exported to {target}")
            return str(target)
        except Exception as exc:
            _log(f"export_backup failed: {exc}")
            return ""

    def import_backup(self) -> str:
        """弹出打开对话框，读取备份文件内容。返回文件内容字符串或空串。"""
        win = self._win()
        if win is None:
            return ""
        try:
            result = win.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=("JSON 备份 (*.json)", "所有文件 (*.*)"),
            )
            if not result:
                return ""
            target = result[0] if isinstance(result, (list, tuple)) else result
            # 用户可能用记事本另存成 ANSI，或从旧备份（GBK）导过来。
            # 只认 utf-8 会直接抛异常，前端却提示「已取消导入」，很误导。
            raw = Path(target).read_bytes()
            text = ""
            for enc in ("utf-8-sig", "utf-8", "gbk", "utf-16"):
                try:
                    text = raw.decode(enc)
                    break
                except Exception:
                    continue
            if not text:
                _log(f"backup import: undecodable file {target}")
                return ""
            _log(f"backup imported from {target} ({len(raw)} bytes)")
            return text
        except Exception as exc:
            _log(f"import_backup failed: {exc}")
            return ""

    # ---------- 窗口 ----------

    def _win(self):
        return self.window_holder.get("window")

    def _snapshot(self, mode: str) -> None:
        """把当前窗口位置（迷你模式还含尺寸）记到指定模式下。

        收起状态下窗口是贴边的小条，尺寸不代表卡片，必须跳过，
        否则退出时会把 20x104 记成卡片尺寸。
        """
        if self.state.get("collapsed"):
            return
        win = self._win()
        if win is None:
            return
        try:
            slot = self.state.setdefault(mode, {})
            slot["x"] = int(win.x)
            slot["y"] = int(win.y)
            if mode == "mini":
                hwnd = _hwnd_of(win)
                if hwnd:
                    _x, _y, w, h = _window_rect(hwnd)
                    if w > 0 and h > 0:
                        slot["w"] = w
                        slot["h"] = h
        except Exception as exc:
            _log(f"snapshot failed: {exc}")

    def get_window_state(self) -> str:
        return json.dumps(
            {
                "mode": self.state.get("mode", "mini"),
                "on_top": bool(self.state.get("on_top", True)),
                "snap": bool(self.state.get("snap", True)),
                "app_name": self.state.get("app_name") or DEFAULT_APP_NAME,
                "mini_preset": int(self.state.get("mini_preset", 1)),
                "collapsed": bool(self.state.get("collapsed", False)),
                "collapse_edge": self.state.get("collapse_edge", ""),
                "collapse_min": bool(self.state.get("collapse_min", True)),
                "auto_collapse": bool(self.state.get("auto_collapse", False)),
                "close_action": self.state.get("close_action", "quit"),
                "hide_taskbar": bool(self.state.get("hide_taskbar", True)),
                "card_view": bool(self.state.get("card_view", False)),
                "category_on": bool(self.state.get("category_on", True)),
                "autostart": is_autostart_enabled(),
            },
            ensure_ascii=False,
        )

    def get_collapsed_state(self) -> str:
        """轻量查询：只回收起状态。

        给前端兜底轮询用。get_window_state 每次都要读注册表判断自启动，
        不能拿来高频调用。
        """
        return json.dumps(
            {
                "collapsed": bool(self.state.get("collapsed")),
                "collapse_edge": self.state.get("collapse_edge", ""),
            },
            ensure_ascii=False,
        )

    # ---------- 应用名 ----------

    def set_app_name(self, name: str) -> str:
        """重命名应用。同时更新窗口标题，前端会同步小卡片与侧边栏。"""
        name = str(name or "").strip()[:16]
        if not name:
            return self.get_window_state()
        self.state["app_name"] = name
        win = self._win()
        # SetWindowTextW 是纯 user32，不会引发跨线程 Invoke 死锁
        win_set_title(_hwnd_of(win) if win is not None else 0, name)
        save_state(self.state)
        return self.get_window_state()

    # ---------- 贴边 / 尺寸 ----------

    def set_snap(self, enabled) -> str:
        self.state["snap"] = bool(enabled)
        save_state(self.state)
        return self.get_window_state()

    def set_collapse_min(self, enabled) -> str:
        """开关：最小化时是否收进屏幕边缘。

        与「贴边后自动收起」互斥：两种收边方式同时开着会互相打架，
        开一个就把另一个关掉。
        """
        value = bool(enabled)
        self.state["collapse_min"] = value
        if value:
            self.state["auto_collapse"] = False
        save_state(self.state)
        return self.get_window_state()

    def set_card_view(self, enabled) -> str:
        """开关：卡片视图（开启后主界面切为卡片式布局，导航同步换成星标/计划/已完成）。"""
        self.state["card_view"] = bool(enabled)
        save_state(self.state)
        return self.get_window_state()

    def set_category_on(self, enabled) -> str:
        """开关：分类功能（与手机端共享 category 字段，WebDAV 互通）。"""
        self.state["category_on"] = bool(enabled)
        save_state(self.state)
        return self.get_window_state()

    def set_close_action(self, action) -> str:
        """关闭按钮的行为：quit = 退出应用，tray = 收进托盘。"""
        value = str(action or "").strip()
        if value in ("quit", "tray"):
            self.state["close_action"] = value
            save_state(self.state)
        return self.get_window_state()

    def set_auto_collapse(self, enabled) -> str:
        """开关：拖到屏幕边缘松手后是否直接收进边缘。

        与「最小化收进边缘」互斥，开一个关另一个。
        """
        value = bool(enabled)
        self.state["auto_collapse"] = value
        if value:
            self.state["collapse_min"] = False
        save_state(self.state)
        return self.get_window_state()

    def set_autostart(self, enabled) -> str:
        """开关：开机自启动（写 HKCU 的 Run 键，无需管理员权限）。"""
        write_autostart(bool(enabled))
        return self.get_window_state()

    def _mute_snap(self, seconds: float = 0.9) -> None:
        """接下来一小段时间内不做自动贴边。"""
        self._suppress_snap_until = time.monotonic() + seconds

    def set_dragging(self, flag) -> bool:
        """前端拖动窗口期间置位：此时不做自动贴边。

        拖动是 JS 逐帧调 move 模拟的，拖动中停顿超过防抖时长会被误判成
        「拖完了」，窗口自己弹到边上。有这面旗子就能分清。
        """
        if flag:
            self._user_dragged = True
        self._dragging = bool(flag)
        return self._dragging

    def snap_now(self) -> str:
        """拖动结束后调用：靠近屏幕边缘就吸上去，需要时直接收进边缘。

        吸附和自动收起必须在同一个调用里做完，前端才知道窗口最终是什么形态。
        之前收起是后端防抖线程单独干的，前端毫不知情：页面还按 380x560 排版，
        却被硬塞进 104x20 的窗口 —— 看起来就是「整个软件被压成一根条」，
        连放大的三个点都不见了。
        """
        win = self._win()
        if win is None or self.state.get("collapsed"):
            return self.get_window_state()
        if not bool(self.state.get("snap", True)):
            return self.get_window_state()

        result = snap_window_to_edge(win, True)
        if not result:
            return self.get_window_state()

        _log(f"snapped to {result}")
        self._snapshot(self.state.get("mode", "mini"))

        # 只有用户真的拖过才自动收；程序自己挪窗口（切模式、展开）不算
        if (bool(self.state.get("auto_collapse", False))
                and self._user_dragged
                and not self.state.get("collapsed")):
            edge = self._nearest_edge(win, limit=None)
            if edge:
                self._mute_snap(1.0)
                return self.collapse_window(edge)

        save_state(self.state)
        return self.get_window_state()

    def set_mini_preset(self, index) -> str:
        """切换迷你卡片尺寸档位。"""
        win = self._win()
        try:
            idx = int(index)
        except Exception:
            return self.get_window_state()
        if idx < 0 or idx >= len(MINI_PRESETS):
            return self.get_window_state()

        self.state["mini_preset"] = idx
        w, h, _name = MINI_PRESETS[idx]
        w, h = fit_window_size(w, h, "mini")
        self.state.setdefault("mini", {})
        self.state["mini"]["w"] = w
        self.state["mini"]["h"] = h

        if win is not None and self.state.get("mode", "mini") == "mini":
            self._mute_snap()
            try:
                win.resize(w, h)
                tx, ty = clamp_to_screen(int(win.x), int(win.y), w, h)
                win.move(tx, ty)
            except Exception as exc:
                _log(f"set_mini_preset failed: {exc}")
            shape_window(win, 22)

        save_state(self.state)
        return self.get_window_state()

    # ---------- 自由缩放 ----------

    def resize_window(self, w, h) -> str:
        """拖动手柄时的实时改尺寸（高频调用，不落盘）。"""
        win = self._win()
        if win is None:
            return self.get_window_state()
        try:
            cw = max(MINI_MIN[0], min(int(w), 1200))
            ch = max(MINI_MIN[1], min(int(h), 1400))
            win.resize(cw, ch)
        except Exception as exc:
            _log(f"resize_window failed: {exc}")
        return ""

    def finish_resize(self) -> str:
        """松手后收尾：重新裁圆角、识别是否命中档位、落盘。"""
        win = self._win()
        if win is None:
            return self.get_window_state()
        try:
            _x, _y, w, h = _window_rect(_hwnd_of(win))
        except Exception:
            w, h = 0, 0

        if w > 0 and h > 0:
            idx = -1
            for i, (pw, ph, _n) in enumerate(MINI_PRESETS):
                if abs(w - pw) <= 4 and abs(h - ph) <= 4:
                    idx = i
                    break
            self.state["mini_preset"] = idx
            slot = self.state.setdefault("mini", {})
            slot["w"] = w
            slot["h"] = h
            # 缩放后可能顶出屏幕，拉回来
            try:
                tx, ty = clamp_to_screen(int(win.x), int(win.y), w, h)
                if (tx, ty) != (int(win.x), int(win.y)):
                    win.move(tx, ty)
                slot["x"], slot["y"] = tx, ty
            except Exception:
                pass

        shape_window(win, 22 if self.state.get("mode", "mini") == "mini" else 14)
        save_state(self.state)
        return self.get_window_state()

    def _mini_size(self) -> tuple[int, int]:
        """迷你模式当前应有的尺寸：命中档位用档位值，否则用记录的自定义值。"""
        idx = self.state.get("mini_preset", 1)
        slot = self.state.get("mini") or {}
        if isinstance(idx, int) and 0 <= idx < len(MINI_PRESETS):
            return MINI_PRESETS[idx][0], MINI_PRESETS[idx][1]
        try:
            w = int(slot.get("w") or MINI_PRESETS[1][0])
            h = int(slot.get("h") or MINI_PRESETS[1][1])
            return max(MINI_MIN[0], w), max(MINI_MIN[1], h)
        except Exception:
            return MINI_PRESETS[1][0], MINI_PRESETS[1][1]

    def apply_region(self) -> bool:
        """重新给窗口裁圆角（切换模式/尺寸后调用）。"""
        win = self._win()
        if win is None:
            return False
        radius = 22 if self.state.get("mode", "mini") == "mini" else 14
        return shape_window(win, radius)

    def set_mode(self, mode: str) -> str:
        """切换 迷你 / 完整 模式，返回新状态 JSON。"""
        win = self._win()
        if win is None or mode not in ("mini", "full"):
            return self.get_window_state()

        prev = self.state.get("mode", "mini")
        if prev == mode:
            return self.get_window_state()

        self._snapshot(prev)
        self.state["mode"] = mode

        if mode == "mini":
            w, h = self._mini_size()
        else:
            w, h = FULL_W, FULL_H
        # 720p / 2K / 4K 按屏幕工作区自适应，1080p 保持设计尺寸
        w, h = fit_window_size(w, h, mode)

        try:
            win.resize(w, h)
        except Exception as exc:
            _log(f"resize failed: {exc}")

        # 目标模式有记录位置就用它，否则以当前窗口中心为准展开/收起，
        # 最后统一钳制到屏幕内，避免大窗口跑出屏幕。
        slot = self.state.get(mode, {})
        try:
            if slot.get("x") is not None and slot.get("y") is not None:
                tx, ty = int(slot["x"]), int(slot["y"])
            else:
                try:
                    if prev == "mini":
                        pw, ph = self._mini_size()
                    else:
                        pw, ph = FULL_W, FULL_H
                    pw, ph = fit_window_size(pw, ph, prev)
                    cx = int(win.x) + pw // 2
                    cy = int(win.y) + ph // 2
                    tx, ty = cx - w // 2, cy - h // 2
                except Exception:
                    tx, ty = centered_position(w, h)

            tx, ty = clamp_to_screen(tx, ty, w, h)
            win.move(tx, ty)
            # 记录钳制后的实际位置，下次切换可直接复用
            self.state.setdefault(mode, {})
            self.state[mode]["x"], self.state[mode]["y"] = tx, ty
        except Exception as exc:
            _log(f"move failed: {exc}")

        # 尺寸变了要重新裁圆角，否则裁剪区域还是旧尺寸
        shape_window(win, 22 if mode == "mini" else 14)

        save_state(self.state)
        return self.get_window_state()

    def toggle_hide_taskbar(self) -> str:
        """★2026-12-16 切换「任务栏显示」：隐藏时只在托盘，恢复时任务栏有按钮。"""
        win = self._win()
        new_val = not bool(self.state.get("hide_taskbar", True))
        self.state["hide_taskbar"] = new_val
        hide_from_taskbar(_hwnd_of(win) if win is not None else 0, new_val)
        save_state(self.state)
        return self.get_window_state()

    def toggle_on_top(self) -> str:
        win = self._win()
        new_val = not bool(self.state.get("on_top", True))
        self.state["on_top"] = new_val
        # 绝不能写 win.on_top：js_api 线程碰 WinForms 属性会和 UI 线程互等死锁
        win_set_topmost(_hwnd_of(win) if win is not None else 0, new_val)
        save_state(self.state)
        return self.get_window_state()

    def set_on_top(self, value) -> str:
        """显式设置置顶状态。

        开关改成「立即翻转本地状态再发请求」之后，连点两下会发出两个请求。
        如果再走 toggle，两次翻转互相抵消，窗口状态和界面就对不上了。
        """
        on_top = bool(value)
        self.state["on_top"] = on_top
        win = self._win()
        win_set_topmost(_hwnd_of(win) if win is not None else 0, on_top)
        save_state(self.state)
        return self.get_window_state()

    def minimize_window(self):
        """最小化。

        「最小化时收进边缘」开着（默认）时，不管窗口此刻在哪，都缩成贴边小条，
        再点一下还原。之前要求窗口正好贴着屏幕边才收，很多人点完没反应，
        以为功能坏了 —— 现在位置无关，点最小化必然缩小。
        关掉这个开关就退回系统最小化。
        """
        win = self._win()
        if win is None:
            return ""
        if bool(self.state.get("collapse_min", True)):
            edge = self._nearest_edge(win, limit=None)
            if edge:
                return self.collapse_window(edge)
        # win.minimize() 内部是同步 Invoke，js_api 线程里会死锁，改走 user32
        win_minimize(_hwnd_of(win))
        # 隐藏任务栏时最小化后找不到窗口，托盘气泡明确告知恢复方式
        if self.state.get("hide_taskbar", True):
            try:
                self._ensure_tray().notify("已最小化到托盘，点击托盘图标可恢复")
            except Exception:
                pass
        return ""

    # ---------- 收进屏幕边缘 ----------

    def _nearest_edge(self, win, limit: int | None = EDGE_SNAP_PX) -> str | None:
        """窗口离哪条屏幕边最近。

        limit=None 时不看距离，直接返回最近的一条边（最小化收边用）。
        """
        try:
            hwnd = _hwnd_of(win)
            if not hwnd:
                return None
            x, y, w, h = _window_rect(hwnd)
            sx, sy, sw, sh = _screen_for(x, y, w, h)
            gaps = {
                "left": abs(x - sx),
                "right": abs(sx + sw - (x + w)),
                "top": abs(y - sy),
                "bottom": abs(sy + sh - (y + h)),
            }
            edge = min(gaps, key=gaps.get)
            if limit is not None and gaps[edge] > limit:
                return None
            return edge
        except Exception as exc:
            _log(f"nearest edge failed: {exc}")
            return None

    def collapse_now(self) -> str:
        """空闲自动收起：卡在小卡片上放着一会儿没动，就缩成贴边小条。

        只在小卡片里做，完整视图是正经工作区，不能自己消失。
        """
        win = self._win()
        if win is None or self.state.get("collapsed"):
            return self.get_window_state()
        if self.state.get("mode", "mini") != "mini":
            return self.get_window_state()
        edge = self._nearest_edge(win, limit=None)
        if not edge:
            return self.get_window_state()
        self._mute_snap(1.0)
        _log(f"idle collapse -> {edge}")
        return self.collapse_window(edge)

    def collapse_window(self, edge: str) -> str:
        win = self._win()
        if win is None or self.state.get("collapsed"):
            return self.get_window_state()
        # edge 为 None 时以前会掉进 else 分支当成「贴底边」，
        # 窗口莫名其妙跑到屏幕底下。没有方向就什么都不做。
        if edge not in ("left", "right", "top", "bottom"):
            _log(f"collapse_window: bad edge {edge!r}")
            return self.get_window_state()

        try:
            hwnd = _hwnd_of(win)
            x, y, w, h = _window_rect(hwnd)
        except Exception:
            return self.get_window_state()

        # 记住展开时要回到哪儿（按当前模式存，完整视图要回到完整尺寸）
        mode = self.state.get("mode", "mini")
        slot = self.state.setdefault(mode, {})
        slot["x"], slot["y"], slot["w"], slot["h"] = x, y, w, h

        if edge in ("left", "right"):
            nw, nh = COLLAPSE_THIN, COLLAPSE_LONG
        else:
            nw, nh = COLLAPSE_LONG, COLLAPSE_THIN

        sx, sy, sw, sh = _screen_for(x, y, w, h)

        if edge == "left":
            nx = sx
            ny = y + h // 2 - nh // 2
        elif edge == "right":
            nx = sx + sw - nw
            ny = y + h // 2 - nh // 2
        elif edge == "top":
            ny = sy
            nx = x + w // 2 - nw // 2
        else:  # bottom
            ny = sy + sh - nh
            nx = x + w // 2 - nw // 2

        # margin=0：收进边缘就要贴死在边上，不能留 8px 缝
        nx, ny = clamp_to_screen(nx, ny, nw, nh, margin=0)

        self.state["collapsed"] = True
        self.state["collapse_edge"] = edge

        try:
            win.resize(nw, nh)
        except Exception as exc:
            _log(f"collapse resize failed: {exc}")
        try:
            win.move(nx, ny)
        except Exception as exc:
            _log(f"collapse move failed: {exc}")
        shape_window(win, 10)

        save_state(self.state)
        _log(f"collapsed to {edge} ({nx},{ny} {nw}x{nh})")
        return self.get_window_state()

    def expand_window(self) -> str:
        win = self._win()
        if win is None or not self.state.get("collapsed"):
            return self.get_window_state()

        mode = self.state.get("mode", "mini")
        slot = self.state.get(mode) or {}
        if mode == "full":
            fallback_w, fallback_h = FULL_W, FULL_H
        else:
            # 用 _mini_size()：mini_preset 可能是 -1（用户自由缩放过），
            # 直接拿 MINI_PRESETS[-1] 会取到「宽大」那一档，尺寸凭空变掉
            fallback_w, fallback_h = self._mini_size()
        w = int(slot.get("w") or fallback_w)
        h = int(slot.get("h") or fallback_h)
        self._mute_snap(1.1)

        self.state["collapsed"] = False
        self.state["collapse_edge"] = ""

        try:
            win.resize(w, h)
        except Exception as exc:
            _log(f"expand resize failed: {exc}")
        try:
            x = int(slot.get("x")) if slot.get("x") is not None else int(win.x)
            y = int(slot.get("y")) if slot.get("y") is not None else int(win.y)
            tx, ty = clamp_to_screen(x, y, w, h)
            win.move(tx, ty)
        except Exception as exc:
            _log(f"expand move failed: {exc}")
        shape_window(win, 22 if mode == "mini" else 14)

        save_state(self.state)
        _log(f"expanded from edge ({w}x{h})")
        return self.get_window_state()

    def close_window(self) -> None:
        self._snapshot(self.state.get("mode", "mini"))
        save_state(self.state)
        # 关窗前把还没推的云端改动赶完（最多 2 秒，不卡关闭）
        self.flush_sync()
        if self.state.get("close_action", "quit") == "tray" and self._hide_to_tray():
            return
        self.quit_app()

    # ---------- 托盘 ----------

    def _tray_show(self) -> None:
        """从托盘恢复窗口。只调 user32，不碰 .NET 对象。"""
        win = self._win()
        hwnd = _hwnd_of(win) if win is not None else 0
        if not hwnd:
            return
        win_show(hwnd)

    def _ensure_tray(self) -> bool:
        if self._tray is not None:
            return True
        icon = _resource_dir() / "app.ico"
        if not icon.exists():
            _log("tray icon missing")
            return False
        self._tray = TrayIcon(
            icon,
            self.state.get("app_name") or DEFAULT_APP_NAME,
            on_show=self._tray_show,
            on_quit=self.quit_app,
        )
        ok = self._tray.start()
        if not ok:
            self._tray = None
        _log(f"tray start -> {ok}")
        return ok

    def _hide_to_tray(self) -> bool:
        if not self._ensure_tray():
            return False
        win = self._win()
        hwnd = _hwnd_of(win) if win is not None else 0
        if not hwnd:
            return False
        _u32.ShowWindow(ctypes.c_void_p(hwnd), SW_HIDE)
        _log("hide to tray")
        return True

    def quit_app(self) -> None:
        """真正退出（托盘菜单与关闭按钮共用）。"""
        tray = self._tray
        self._tray = None
        if tray is not None:
            try:
                tray.stop()
            except Exception as exc:
                _log(f"tray stop failed: {exc}")
        win = self._win()
        if win is not None:
            # 先投递 WM_CLOSE 让 pywebview 走正常关闭流程（会落盘、退出消息循环）
            if win_request_close(_hwnd_of(win)):
                return
            try:
                win.destroy()
            except Exception as exc:
                _log(f"destroy failed: {exc}")


# --------------------------------------------------------------------------
# 系统通知（Windows Toast，无需额外依赖）
# --------------------------------------------------------------------------


def _send_toast(title: str, message: str) -> bool:
    """通过 Windows Runtime 发送 Toast 通知，无需第三方依赖。"""
    try:
        import subprocess

        script = (
            "[Windows.UI.Notifications.ToastNotificationManager, "
            "Windows.UI.Notifications, ContentType=WindowsRuntime] > $null\n"
            "$t=[Windows.UI.Notifications.ToastNotificationManager]::"
            "GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)\n"
            "$n=$t.GetElementsByTagName('text')\n"
            "$n.Item(0).AppendChild($t.CreateTextNode(" + ps_quote(title) + ")) > $null\n"
            "$n.Item(1).AppendChild($t.CreateTextNode(" + ps_quote(message) + ")) > $null\n"
            "[Windows.UI.Notifications.ToastNotificationManager]::"
            "CreateToastNotifier(" + ps_quote(APP_NAME) + ").Show("
            "[Windows.UI.Notifications.ToastNotification]::new($t))\n"
        )
        r = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            timeout=10,
            capture_output=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        # 以前无条件 return True：通知其实没弹出来也当成功，
        # 到期提醒静默消失，日志里一个字都没有，根本没法排查。
        if r.returncode != 0:
            err = (r.stderr or b"").decode("utf-8", "ignore").strip()[:300]
            _log(f"toast failed rc={r.returncode}: {err}")
            return False
        return True
    except Exception as exc:
        _log(f"toast failed: {exc}")
        return False


def ps_quote(s: str) -> str:
    return "'" + str(s).replace("'", "''") + "'"


# --------------------------------------------------------------------------
# 到期提醒调度
# --------------------------------------------------------------------------


def _hm_to_minutes(hm: str) -> int | None:
    try:
        h, m = hm.split(":")[:2]
        return int(h) * 60 + int(m)
    except Exception:
        return None


def collect_reminders(
    items: list,
    today: str,
    now_hm: str,
    notified: set[str],
    grace_minutes: int = 360,
) -> list[tuple[str, str, str, bool]]:
    """纯函数：算出「这一刻应该处理哪些提醒」。

    返回 [(去重键, 通知标题, 通知内容, 是否弹窗)]。
    抽成纯函数是为了能脱离线程直接单测。

    规则：
      - 已完成的跳过
      - 日期早于今天 → 逾期提醒，每天一次
      - 日期等于今天且设了时间 → 到点提醒；超过宽限期（默认 6 小时）
        只记录不弹窗，避免晚上打开应用时被一堆陈旧提醒轰炸
      - 日期等于今天但没设时间 → 当天提醒一次
    去重键包含 due 与 time，因此重复任务滚到下一次后会自动重新提醒。
    """
    out: list[tuple[str, str, str, bool]] = []
    now_min = _hm_to_minutes(now_hm) or 0

    for t in items:
        if not isinstance(t, dict) or t.get("done"):
            continue
        due = t.get("due") or ""
        if not due:
            continue
        tid = str(t.get("id", ""))
        title = str(t.get("title", ""))[:60]
        when = t.get("time") or ""

        if due < today:
            # 键里必须带「今天」：以前只有 tid|due，逾期任务提醒过一次就
            # 永远不会再提醒（注释写着每天一次，实现却是终身一次）。
            key = f"{tid}|{due}|overdue|{today}"
            if key not in notified:
                out.append((key, "待办已逾期", title, True))
        elif due == today:
            if when:
                when_min = _hm_to_minutes(when)
                if when_min is None:
                    continue
                if now_min >= when_min:
                    key = f"{tid}|{due}|{when}"
                    if key not in notified:
                        late = now_min - when_min
                        out.append((key, f"待办提醒 {when}", title, late <= grace_minutes))
            else:
                key = f"{tid}|{due}|day"
                if key not in notified:
                    out.append((key, "今天到期", title, True))
    return out


def _reminder_loop(api: Api, stop: threading.Event) -> None:
    """每 30 秒检查一次到期任务，已提醒记录持久化，避免重启后重复打扰。"""
    notified_store = JsonList(NOTIFIED_FILE)
    notified: set[str] = set(str(x) for x in notified_store.load() if isinstance(x, str))
    _log(f"reminder loop start, notified={len(notified)}")

    while not stop.wait(30):
        try:
            items = api.store.load()
            today = time.strftime("%Y-%m-%d")
            now_hm = time.strftime("%H:%M")

            due_list = collect_reminders(items, today, now_hm, notified)
            if not due_list:
                continue

            for key, title, message, show in due_list:
                notified.add(key)
                if show:
                    _send_toast(title, message)
                else:
                    _log(f"stale reminder skipped: {key}")

            # 清理 45 天前的记录并落盘，顺便限制总量
            cutoff = time.strftime("%Y-%m-%d", time.localtime(time.time() - 45 * 86400))
            kept = set()
            for k in notified:
                parts = k.split("|")
                # ★逾期键是 id|due|overdue|提醒日，普通键是 id|due|time 或 id|due|day。
                #   原来一律取 parts[1]（原始 due），due 在 45 天前的逾期任务今天刚提醒，
                #   下一轮清理就把键丢了 → 每 30 秒重复弹一次，无限循环。
                idx = 3 if len(parts) >= 4 and parts[2] == "overdue" else 1
                if len(parts) > idx and parts[idx] >= cutoff:
                    kept.add(k)
            notified = kept
            notified_store.save(sorted(notified)[-2000:])
        except Exception as exc:
            _log(f"reminder loop error: {exc}")


# --------------------------------------------------------------------------
# 入口
# --------------------------------------------------------------------------


def main() -> None:
    if not acquire_single_instance_lock():
        print("程序已在运行，请勿重复启动。")
        sys.exit(0)

    ui_dir = _resource_dir()
    index = ui_dir / "index.html"
    if not index.exists():
        print(f"找不到界面文件: {index}")
        sys.exit(1)

    store = Store(DATA_FILE)
    state = load_state()
    holder: dict = {}
    api = Api(store, holder, state)

    # 必须传普通文件路径（而非 file:// URI）：
    # pywebview 的 is_local_url() 对 file:// 返回 False，
    # 本地静态服务器不会启动，而 JS API 桥接正是走该服务器的
    # /js_api/{uid} POST 路由 —— 用 file:// 会导致数据无法持久化。
    url = str(index)
    _log(f"loading {url}")

    mode = state.get("mode", "mini")
    preset_idx = state.get("mini_preset", 1)
    if isinstance(preset_idx, int) and 0 <= preset_idx < len(MINI_PRESETS):
        preset_w, preset_h = MINI_PRESETS[preset_idx][0], MINI_PRESETS[preset_idx][1]
    else:
        # -1：用户自由缩放过，用记录的自定义尺寸
        _mini_slot = state.get("mini") or {}
        preset_w = int(_mini_slot.get("w") or MINI_PRESETS[1][0])
        preset_h = int(_mini_slot.get("h") or MINI_PRESETS[1][1])
    width = preset_w if mode == "mini" else FULL_W
    height = preset_h if mode == "mini" else FULL_H
    app_title = state.get("app_name") or DEFAULT_APP_NAME

    window = webview.create_window(
        app_title,
        url=url,
        js_api=api,
        width=width,
        height=height,
        # 故意不设 min_size：收起成 20px 小条时，
        # 把 WinForms 的 MinimumSize 调大/调小会触发跨线程 Invoke，
        # 而 js_api 回调本身在非 UI 线程，会直接死锁。
        # 最小尺寸由 resize_window / 前端手柄自己钳制。
        min_size=(1, 1),
        # 无边框 + 透明：窗口本身不画背景，圆角与阴影全部由页面绘制，
        # 这样迷你卡片才能真正像浮在桌面上的一块玻璃。
        frameless=True,
        # easy_drag 绝对不能再开：它会往 window 上挂一个全局 mousedown，
        # 窗口里任何位置按下鼠标都开始拖窗口。后果是——
        # 点按钮时手抖两像素，窗口先被拖走，click 目标丢失，按钮「点不动」；
        # 拖拽排序、框选文字、拖右下角缩放也全被抢。
        # 标题栏拖动由 .pywebview-drag-region 单独负责，不依赖 easy_drag。
        easy_drag=False,
        # 透明这件事试到底了，结论是不行，别再轻易动：
        #  · transparent=True 只让 WebView2 不画底，WinForms 那层底色还在，
        #    结果是一圈浅灰白边；
        #  · 色键打洞（WS_EX_LAYERED + LWA_COLORKEY）视觉上真能透出桌面，
        #    但分层窗口的命中测试拿不到 WebView2 的内容，整个窗口点不动；
        #  · Win11 的 DWM backdrop（亚克力）在 WebView2 窗口上不渲染。
        # 所以保持不透明，卡片靠 CSS 渐变 + 高光做玻璃感。
        transparent=False,
        # shadow=True 会让 pywebview 走 DWM 渲染策略（NCRENDERING=ENABLED），
        # 这是 Windows 11 原生圆角生效的前提，同时带回系统投影。
        shadow=True,
        on_top=bool(state.get("on_top", True)),
        text_select=True,
        confirm_close=False,
    )
    holder["window"] = window

    def on_shown() -> None:
        """首次显示时校正尺寸并按上次记录定位。

        pywebview 在 Windows 上先按“带边框”的尺寸设置窗口，之后才切换为无边框，
        导致客户区少掉一圈边框厚度（实测 380x560 会变成 364x521）。
        所以显示后再按目标尺寸 resize 一次，把尺寸拉回设计值。
        """
        nonlocal width, height
        width, height = fit_window_size(width, height, mode)
        _log(f"on_shown: mode={mode} target={width}x{height} collapsed={state.get('collapsed')}")

        try:
            window.resize(width, height)
        except Exception as exc:
            _log(f"initial resize failed: {exc}")

        # 先把圆角裁好再定位，避免先闪一下方角
        shape_window(window, 22 if mode == "mini" else 14)

        # ★2026-12-16 从 Windows 任务栏隐藏窗口按钮（只在托盘显示）
        #   ★关键：隐藏任务栏后必须让托盘图标常驻，否则用户找不到程序！
        #   原来托盘图标只在点 X 选「收进托盘」时才创建，正常运行时没有。
        if state.get("hide_taskbar", True):
            hide_from_taskbar(_hwnd_of(window), True)
            try:
                api._ensure_tray()
            except Exception as exc:
                _log(f"tray ensure on shown failed: {exc}")

        try:
            slot_state = state.get(mode, {})
            if slot_state.get("x") is not None and slot_state.get("y") is not None:
                tx, ty = int(slot_state["x"]), int(slot_state["y"])
            else:
                # 默认贴右下角（工作区已扣任务栏，不用再额外减任务栏高度）
                scr = webview.screens[0]
                sx, sy, sw, sh = screen_work_area(scr)
                margin = 28
                tx = sx + sw - width - margin
                ty = sy + sh - height - margin
            # 恢复的窗口若与任一显示器不相交（换屏、改缩放或旧版存了物理坐标），
            # 自动重置到主屏中央，避免「程序在跑但看不到窗口」
            if not rect_visible_on_any_screen(tx, ty, width, height):
                _log(f"restore off-screen ({tx},{ty} {width}x{height}) -> centered")
                tx, ty = centered_position(width, height)
            tx, ty = clamp_to_screen(tx, ty, width, height)
            window.move(tx, ty)
        except Exception as exc:
            _log(f"initial position failed: {exc}")

        # 尺寸与位置都定下来后再裁一次，确保圆角与最终几何匹配
        shape_window(window, 22 if mode == "mini" else 14)

        # 启动阶段别吸附、别自动收起
        api._quiet_until = time.monotonic() + 2.0

    # ---- 拖动结束后自动贴边 ----
    # pywebview 的 moved 事件会在拖动过程中持续触发，没法区分「正在拖」和「拖完了」。
    # 用防抖：每次移动重置一个 0.45s 的定时器，定时器到期才算拖动结束，此时再吸附。
    snap_timer: dict = {"t": None}
    snap_busy = {"v": False}

    def _do_auto_snap() -> None:
        if snap_busy["v"] or not state.get("snap", True) or getattr(api, "_dragging", False):
            return
        if time.monotonic() < getattr(api, "_suppress_snap_until", 0.0):
            return
        if time.monotonic() < getattr(api, "_quiet_until", 0.0):
            return
        win = holder.get("window")
        if win is None:
            return
        snap_busy["v"] = True
        try:
            moved_to = snap_window_to_edge(win, True)
            if moved_to:
                _log(f"auto snap -> {moved_to}")
                api._snapshot(state.get("mode", "mini"))
                save_state(state)
                # 贴到边就收进边缘，不用再点一次最小化
                if (state.get("auto_collapse", False)
                        and getattr(api, "_user_dragged", False)
                        and not state.get("collapsed")):
                    api._mute_snap(1.0)
                    api.collapse_window(api._nearest_edge(win, limit=None))
        except Exception as exc:
            _log(f"auto snap failed: {exc}")
        finally:
            snap_busy["v"] = False

    def on_moved(_x, _y) -> None:
        if state.get("collapsed") or not state.get("snap", True) or snap_busy["v"]:
            return
        old = snap_timer.get("t")
        if old is not None:
            try:
                old.cancel()
            except Exception:
                pass
        timer = threading.Timer(0.45, _do_auto_snap)
        timer.daemon = True
        snap_timer["t"] = timer
        timer.start()

    def on_closing() -> None:
        timer = snap_timer.get("t")
        if timer is not None:
            try:
                timer.cancel()
            except Exception:
                pass
        api._snapshot(state.get("mode", "mini"))
        save_state(state)
        # 系统关闭 / 点 X 同样要赶完待推送的改动
        try:
            api.flush_sync()
        except Exception:
            pass

    try:
        window.events.shown += on_shown
        window.events.moved += on_moved
        window.events.closing += on_closing
    except Exception as exc:
        _log(f"event hook failed: {exc}")

    stop = threading.Event()
    t = threading.Thread(target=_reminder_loop, args=(api, stop), daemon=True)
    t.start()

    _log(f"app start v{VERSION}, mode={mode}, data={DATA_FILE}")

    try:
        webview.start(debug=False)
    finally:
        stop.set()
        _log("app exit")


if __name__ == "__main__":
    main()
