"""桌面多分辨率适配测试（720p / 1080p / 2K / 4K）。"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import app as appmod  # noqa: E402


class Frame:
    def __init__(self, x, y, w, h):
        self.X, self.Y, self.Width, self.Height = x, y, w, h


class Screen:
    def __init__(self, w, h, scale=1.0, work_h=None):
        self.x, self.y, self.width, self.height = 0, 0, w, h
        self.scale = scale
        self.frame = Frame(0, 0, w, h - (48 if work_h is None else work_h))


def main():
    passed, failed = 0, []

    def check(name, cond, detail=""):
        nonlocal passed
        if cond:
            passed += 1
            print(f"OK   {name}")
        else:
            failed.append(name)
            print(f"FAIL {name} :: {detail}")

    s720 = Screen(1280, 720, 1.0, 40)       # 工作区 1280x680
    s1080 = Screen(1920, 1080, 1.0, 48)     # 工作区 1920x1032
    s2k = Screen(2560, 1440, 1.5, 48)       # 2K 100% 逻辑 2560x1440
    s4k = Screen(1920, 1080, 2.0, 48)       # 4K 200% 逻辑 1920x1080
    s4k_150 = Screen(2560, 1440, 1.5, 48)   # 4K 150% 逻辑 2560x1440

    check("工作区扣除任务栏", appmod.screen_work_area(s720)[3] == 680)
    check("无 frame 时按 48px 估算",
          appmod.screen_work_area(type("S", (), {"x": 0, "y": 0, "width": 1920, "height": 1080})())[3] == 1032)

    # 720p：完整视图不能盖任务栏
    w, h = appmod.fit_window_size(appmod.FULL_W, appmod.FULL_H, "full", s720)
    check("720p 完整视图收进工作区", w <= 1280 - 24 and h <= 680 - 24, (w, h))
    check("720p 完整视图仍可用", w >= 800 and h >= 560, (w, h))
    mw, mh = appmod.fit_window_size(appmod.MINI_W, appmod.MINI_H, "mini", s720)
    check("720p 迷你卡片收进工作区", mw <= 1256 and mh <= 656 and mh >= 360, (mw, mh))

    # 1080p：保持设计尺寸
    w, h = appmod.fit_window_size(appmod.FULL_W, appmod.FULL_H, "full", s1080)
    check("1080p 完整视图保持 1080x720", (w, h) == (1080, 720), (w, h))
    mw, mh = appmod.fit_window_size(appmod.MINI_W, appmod.MINI_H, "mini", s1080)
    check("1080p 迷你卡片保持 380x560", (mw, mh) == (380, 560), (mw, mh))

    # 4K 200%：逻辑分辨率同 1080p，保持设计尺寸（DPI 由 pywebview 自动换算）
    w, h = appmod.fit_window_size(appmod.FULL_W, appmod.FULL_H, "full", s4k)
    check("4K 200% 逻辑 1080p 保持设计尺寸", (w, h) == (1080, 720), (w, h))

    # 2K / 4K 150%：大屏适度放大，且不超过工作区
    for label, scr in (("2K", s2k), ("4K 150%", s4k_150)):
        w, h = appmod.fit_window_size(appmod.FULL_W, appmod.FULL_H, "full", scr)
        sw, sh = scr.width, scr.frame.Height
        check(f"{label} 完整视图适度放大且不越界",
              w > appmod.FULL_W and h > appmod.FULL_H
              and w <= min(int(sw * 0.70), 1440) and h <= min(int(sh * 0.72), 960),
              (w, h))
        mw, mh = appmod.fit_window_size(appmod.MINI_W, appmod.MINI_H, "mini", scr)
        check(f"{label} 迷你卡片适度放大", mw >= 380 and mh >= 560 and mw <= 560, (mw, mh))

    # 极端小屏不产生非法尺寸
    w, h = appmod.fit_window_size(1080, 720, "full", Screen(800, 600, 1.0, 40))
    check("极端小屏仍有最小可用尺寸", w >= 240 and h >= 240 and w <= 776 and h <= 536, (w, h))

    # ★2K 屏 150% 缩放（报告环境：物理 2560x1600 @144 DPI）：
    #   webview.screens 给物理像素，pywebview move/resize 吃逻辑像素，
    #   必须统一除以 1.5，避免贴边收起坐标被二次放大到屏幕外
    orig_dpi, orig_screens = appmod.dpi_scale, appmod.webview.screens
    try:
        appmod.dpi_scale = lambda hwnd=0: 1.5
        phys = Screen(2560, 1600, 1.5, 64)   # 物理 2560x1600，工作区高 1536
        appmod.webview.screens = [phys]
        lx, ly, lw, lh = appmod.logical_screen(phys)
        check("2K@150% 物理->逻辑换算", (lx, ly, lw, lh) == (0, 0, 1707, 1067), (lx, ly, lw, lh))
        ax, ay, aw, ah = appmod.screen_work_area(phys)
        check("2K@150% 工作区换算为逻辑像素", aw == 1707 and ah == 1024, (aw, ah))
        cx, cy = appmod.clamp_to_screen(2500, 900, 20, 104, margin=0)
        check("2K@150% 贴边收起坐标不越出逻辑屏",
              cx + 20 <= 1707 and round((cx + 20) * 1.5) <= 2560, (cx, cy))
        check("2K@150% 旧版物理坐标判为屏外",
              not appmod.rect_visible_on_any_screen(2540, 659, 20, 104))
        check("2K@150% 逻辑坐标判为屏内",
              appmod.rect_visible_on_any_screen(cx, cy, 20, 104))
    finally:
        appmod.dpi_scale, appmod.webview.screens = orig_dpi, orig_screens

    print(f"\n通过 {passed} / {passed + len(failed)}")
    if failed:
        print("失败:", failed)
        sys.exit(1)


if __name__ == "__main__":
    main()
