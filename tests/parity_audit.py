# -*- coding: utf-8 -*-
"""双端一致性 + Bug 巡检（电脑版 todo-glass ↔ 手机版 todo-android）。

用法：
    python tests/parity_audit.py              # 全量巡检，退出码 0=全过
    python tests/parity_audit.py --quiet      # 只输出失败项
    python tests/parity_audit.py --json       # 机器可读输出

设计原则：
- 只读源码，不联网、不碰用户数据、不改任何文件。
- 每个检查项给出「规则 + 两端证据」，失败即输出具体差异，方便直接修。
- 覆盖四类：①数据模型 ②功能开关 ③WebDAV 契约 ④已知 bug 回归。
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
AND = ROOT.parent / "todo-android"
APP = AND / "app/src/main/java/com/xixi/todo/nativeapp"

FILES = {
    "桌面 app.py": ROOT / "app.py",
    "桌面 webdav_sync.py": ROOT / "webdav_sync.py",
    "桌面 app.js": ROOT / "ui/app.js",
    "桌面 version.json": ROOT / "version.json",
    "手机 TodoStore.kt": APP / "data/TodoStore.kt",
    "手机 TodoSync.kt": APP / "data/TodoSync.kt",
    "手机 QuickInput.kt": APP / "data/QuickInput.kt",
    "手机 TodoApp.kt": APP / "ui/TodoApp.kt",
    "手机 TodoScreens.kt": APP / "ui/TodoScreens.kt",
    "手机 TodoChrome.kt": APP / "ui/TodoChrome.kt",
    "手机 LiquidGlass.kt": APP / "ui/liquid/LiquidGlass.kt",
    "手机 TodoDialogs.kt": APP / "ui/TodoDialogs.kt",
    "手机 build.gradle.kts": AND / "app/build.gradle.kts",
    "手机 version-android.json": ROOT / "version-android.json",
    "手机 Changelog.kt": APP / "ui/Changelog.kt",
}

CACHE: dict[str, str] = {}


def text(key: str) -> str:
    if key not in CACHE:
        p = FILES.get(key)
        CACHE[key] = p.read_text(encoding="utf-8") if p and p.exists() else ""
    return CACHE[key]


RESULTS: list[dict] = []


def check(group: str, name: str, ok: bool, detail: str = "", warn: bool = False) -> None:
    RESULTS.append({"group": group, "name": name, "ok": bool(ok),
                    "detail": detail, "warn": warn})


def evidence(group: str, name: str, cond_a: bool, cond_b: bool, hint: str = "") -> None:
    """两端都要满足同一条规则。"""
    check(group, name, cond_a and cond_b,
          f"桌面={'OK' if cond_a else '缺失'} 手机={'OK' if cond_b else '缺失'}"
          + (f" | {hint}" if hint else ""))


# ---------------------------------------------------------------- 数据模型
def model_fields_kt() -> set[str]:
    s = text("手机 TodoStore.kt")
    i = s.find("data class Todo(")
    if i < 0:
        return set()
    depth, j = 0, i + len("data class Todo")
    while j < len(s):
        if s[j] == "(": depth += 1
        elif s[j] == ")":
            depth -= 1
            if depth == 0: break
        j += 1
    return set(re.findall(r"val\s+(\w+)\s*:", s[i:j]))


def model_fields_js() -> set[str]:
    # 桌面 normalizeTodos 里逐字段读取；也接受 toTodo 构造
    s = text("桌面 app.js")
    fields = set(re.findall(r"\b(?:id|title|priority|due|time|repeat|note|done|createdAt|pinned|order|doneAt|doneCount|category)\b", s))
    return fields


def audit_model() -> None:
    kt = model_fields_kt()
    js = model_fields_js()
    required = {"id", "title", "priority", "due", "time", "repeat", "note",
                "done", "createdAt", "pinned", "order", "doneAt", "doneCount", "category"}
    check("数据模型", "手机 Todo 字段齐全", required <= kt,
          f"缺: {sorted(required - kt)}")
    check("数据模型", "桌面引用全部核心字段", required <= js,
          f"缺: {sorted(required - js)}")
    # 桌面 JS 动态语言无法静态列全字段，重点校验两端都要用到的 14 个字段在手机序列化里齐全
    s = text("手机 TodoStore.kt")
    check("数据模型", "手机 toJson 序列化 14 字段",
          all(re.search(rf'put\("{f}"', s) for f in required),
          "toJson 必须写入全部字段，否则云端同步丢字段")


# ---------------------------------------------------------------- 功能开关
def audit_features() -> None:
    js = text("桌面 app.js")
    app = text("手机 TodoApp.kt")
    scr = text("手机 TodoScreens.kt")
    dlg = text("手机 TodoDialogs.kt")
    store = text("手机 TodoStore.kt")
    quick = text("手机 QuickInput.kt")

    # 快速语法：桌面 golden 规则手机必须都有
    golden = [
        ("!高优先级", "[高中低hml]"),
        ("每天/每日", "每天|每日"),
        ("工作日", "工作日"),
        ("每周", "每周"),
        ("每月", "每月"),
        ("每年", "每年"),
        ("今天", "今(?:天|日|儿)"),
        ("明天", "明(?:天|日|儿)"),
        ("后天", "后(?:天|儿)"),
        ("大后天", "大后(?:天|儿)"),
        ("下周X", "下"),
        ("X点", "点"),
        ("中文数字时间", "cnToInt"),
    ]
    for name, rule in golden:
        check("功能-快速语法", name, rule in quick, f"手机 QuickInput 需含 {rule!r}")

    # 筛选三档 + 桌面对应
    for key, label in (("all", "全部"), ("today", "今天"), ("done", "完成")):
        evidence("功能-筛选", f"筛选「{label}」两端都有",
                 f"'{key}'" in js, f'"{label}"' in scr or f'"{label}"' in app)

    # 优先级三档
    for v in ("high", "medium", "low"):
        evidence("功能-优先级", f"优先级 {v}", f"'{v}'" in js or f'"{v}"' in js,
                 f'"{v}"' in store)

    # 重复五档 + none
    for v in ("daily", "weekday", "weekly", "monthly", "yearly", "none"):
        evidence("功能-重复", f"重复 {v}", f"'{v}'" in js or f'"{v}"' in js,
                 f'"{v}"' in store)

    # 操作能力：两端都要有
    for name, drule, krule in [
        ("置顶", "togglePin", "newPin = !"),
        ("勾选完成", "toggle(", "advanceRepeat"),
        ("拖拽排序", "dragstart|dragover|dragend|drop", "order"),
        ("导出备份", "export_backup", "serialize"),
        ("导入备份", "import_backup", "parse"),
        # 手机端不做系统通知（平台差异，非 bug）
        ("提醒", "notify", "__SKIP__"),
    ]:
        if krule == "__SKIP__":
            check("功能-操作", name + "（手机端平台差异，不做）", True, "仅电脑版有系统通知")
            continue
        # 桌面规则用宽松别名
        dtxt = js + text("桌面 app.py")
        dok = any(x in dtxt for x in drule.split("|"))
        evidence("功能-操作", name, dok,
                 any(x in app or x in store or x in scr for x in krule.split("|")))

    # 手机版特有但必须存在
    for name, rule in [
        ("更新检测", "UpdateChecker"),
        ("二次退出", "BackHandler"),
        ("详情弹窗", "TodoDetailDialog"),
        ("多选编辑", "multiSelect"),
        ("深色模式", "ThemePrefs"),
        ("完整更新日志", "Changelog"),
        ("提醒通知", "ReminderScheduler"),
        ("备份导出导入", "exportLauncher"),
        ("应用内更新", "ApkDownloader"),
        ("开机跨天重排提醒", "BootReceiver"),
    ]:
        check("功能-手机版", name,
              rule in app or rule in scr or rule in dlg or rule in text("手机 TodoSync.kt")
              or (APP / "data/UpdateChecker.kt").exists() and rule == "UpdateChecker"
              or (APP / "ui/theme/ThemePrefs.kt").exists() and rule == "ThemePrefs"
              or (APP / "ui/Changelog.kt").exists() and rule == "Changelog"
              or (APP / "data/ReminderScheduler.kt").exists() and rule == "ReminderScheduler"
              or (APP / "data/ApkDownloader.kt").exists() and rule == "ApkDownloader"
              or (APP / "data/BootReceiver.kt").exists() and rule == "BootReceiver")

    # 底栏四段：全部 / 未完成 / 已逾期 / 完成（不再有「今天」格）
    chrome = text("手机 TodoChrome.kt") if "手机 TodoChrome.kt" in FILES else scr
    for key in ("pending", "overdue", "done", "all"):
        check("功能-底栏四段", f"筛选 {key}", f'"{key}"' in chrome)
    check("功能-底栏四段", "默认页是未完成", 'mutableStateOf("pending")' in app)


# ---------------------------------------------------------------- WebDAV 契约
def audit_webdav() -> None:
    py = text("桌面 webdav_sync.py")
    app = text("桌面 app.py")
    kt = text("手机 TodoSync.kt")
    dlg = text("手机 TodoDialogs.kt")
    todoapp = text("手机 TodoApp.kt")

    evidence("WebDAV", "云端文件名 todos.json",
             "todos.json" in py, "todos.json" in kt)
    evidence("WebDAV", "meta 文件 todos.meta.json",
             "todos.meta.json" in py, "todos.meta.json" in kt)
    evidence("WebDAV", "分类定义文件 categories.json",
             "categories.json" in py, "categories.json" in kt)
    evidence("WebDAV", "分类 meta categories.meta.json",
             "categories.meta.json" in py, "categories.meta.json" in kt)
    evidence("WebDAV", "分类独立同步入口",
             "_sync_categories_once" in app, "syncCategoriesOnce" in kt)
    evidence("WebDAV", "时间戳字段 updatedAt",
             "updatedAt" in py or "updatedAt" in app, "updatedAt" in kt)
    evidence("WebDAV", "Basic 认证",
             "base64" in py, "Credentials.basic" in kt or "basic(" in kt)
    evidence("WebDAV", "PROPFIND 测试连接",
             "PROPFIND" in py, "PROPFIND" in kt)
    evidence("WebDAV", "301/302 视为连通",
             "301" in py and "302" in py, "301" in kt and "302" in kt)
    evidence("WebDAV", "覆盖前备份",
             "_backup_before_overwrite" in app,
             "backupBeforeOverwrite" in text("手机 TodoStore.kt")
             and ("backupBeforeOverwrite" in text("手机 TodoApp.kt")
                  or "backupBeforeOverwrite" in dlg))

    # 冲突判定两端都要有「本地无 meta 保护」+「force 下载跳过反推」
    check("WebDAV", "桌面本地 meta=0 保护", "local_unknown" in app,
          "缺 local_unknown：本地有数据但 meta=0 会被空云端覆盖")
    check("WebDAV", "手机本地 meta=0 保护", "localUnprotected" in todoapp,
          "缺 localUnprotected：同上")
    check("WebDAV", "桌面 force 下载", "force_download" in app,
          "手动下载必须跳过时间戳反推")
    check("WebDAV", "手机手动下载强制覆盖",
          "localIsNewer" not in dlg and "backupBeforeOverwrite" in dlg,
          "手动下载不应反推，且覆盖前要备份")
    check("WebDAV", "上传成功才写 meta（桌面）", "write_meta" in app,
          "桌面 _do_push 成功后写 meta")
    # ★2026-12-10：手机 push 改成多行块（加 metaBefore 防时间戳回退 + markPushed），
    #   旧的单行断言已过期。检查 r.first 守卫 + writeMeta 仍在即可。
    check("WebDAV", "上传成功才写 meta（手机）",
          "r.first" in todoapp and "TodoStore.writeMeta(ctx, now)" in todoapp,
          "手机 persist 上传成功后写 meta（多行块写法）")


# ---------------------------------------------------------------- 已知 bug 回归
def audit_regressions() -> None:
    js = text("桌面 app.js")
    app = text("桌面 app.py")
    scr = text("手机 TodoScreens.kt")
    todoapp = text("手机 TodoApp.kt")
    gradle = text("手机 build.gradle.kts")
    ver = text("桌面 version.json")
    avert = text("手机 version-android.json")

    # 发版血泪：版本号必须升，且两端版本清单与代码一致
    m = re.search(r'^VERSION\s*=\s*"([^"]+)"', app, re.M)
    desk_ver = m.group(1) if m else ""
    try:
        desk_manifest = json.loads(ver).get("version", "")
    except Exception:
        desk_manifest = ""
    check("回归-版本", "桌面代码版本 == version.json", desk_ver == desk_manifest,
          f"app.py={desk_ver} version.json={desk_manifest}（v1.2.0 血泪教训）")

    mv = re.search(r'val vc\s*=\s*(\d+)', gradle)
    vc = int(mv.group(1)) if mv else -1
    expect = f"1.{(vc // 121) % 11}.{(vc // 11) % 11}.{vc % 11}"
    try:
        avert_manifest = json.loads(avert).get("version", "")
    except Exception:
        avert_manifest = ""
    check("回归-版本", "手机清单版本 == vc 公式", avert_manifest == expect,
          f"vc={vc} 公式={expect} 清单={avert_manifest}（vc=11 应为 1.0.1.0）")

    # 桌面 callApi 多参必须数组展开
    check("回归-桥接", "callApi 数组展开", "apply(" in js and "Array.isArray" in js,
          "两参接口会被静默截断成单参")
    # WebView2 没有 prompt
    check("回归-桥接", "主路径用自绘弹窗",
          "function openDialog(" in js and "el.dlgMask" in js
          and "WebView2 不支持 window.prompt" in js,
          "window.prompt 只允许出现在浏览器预览兜底分支")
    # 保存失败看返回值
    check("回归-数据", "保存失败看返回值", "save_todos" in js and "=== false" in js,
          "pywebview 返回 False 不是 rejection")
    # 日志格式
    for tag in ("【修复】", "【优化】"):
        check("回归-日志", f"桌面更新日志含 {tag}", tag in ver)
        check("回归-日志", f"手机更新日志含 {tag}", tag in avert)
    check("回归-日志", "桌面更新日志含【新增】", "【新增】" in ver,
          "当前 notes 只有修复/优化，下次发版补一条【新增】", warn=True)

    # 截图工具不许落桌面（项目硬约定）
    tools = AND / "tools"
    bad = []
    if tools.exists():
        for p in tools.glob("*.py"):
            s = p.read_text(encoding="utf-8", errors="replace")
            for m in re.finditer(r"C:/Users/NIU-XC/Desktop/([A-Za-z0-9_]+\.png)", s):
                name = m.group(1)
                if name.startswith(("qt_", "qv_", "todo_", "multi_", "quick_", "shot", "title", "sync", "upd", "v1_", "icon_", "launcher")):
                    bad.append(f"{p.name}:{name}")
    check("回归-工程", "截图工具不落桌面根目录", not bad, "; ".join(bad[:5]))

    # 手机 Liquid 硬约束（AGSL + RuntimeShader + graphicsLayer）
    files = " ".join(text(k) for k in FILES if "手机" in k and k.endswith(".kt"))
    check("回归-Liquid", "AGSL shader 注释与封装", "AGSL" in files)
    check("回归-Liquid", "graphicsLayer 使用", "graphicsLayer" in files)
    # RuntimeShader 由 Kyant backdrop 库内部调用（lens()），验证依赖 + 实际调用 lens
    gradle = text("手机 build.gradle.kts")
    check("回归-Liquid", "AGSL RuntimeShader 依赖（Kyant backdrop）",
          "kyant0:backdrop" in gradle and "lens(" in files,
          "RuntimeShader 由库 lens() 内部调用；必须依赖库且有实际 lens() 调用")


# ---------------------------------------------------------------- 测试套件
def run_suites() -> list[dict]:
    """跑所有静态对照测试，汇总每项结果。不跑 GUI/前端（需浏览器）。"""
    import subprocess

    suites = [
        ("sync parity", "tests/test_sync_parity.py"),
        ("logic parity", "tests/test_logic_parity.py"),
        ("quick parity", "tests/test_quick_parity.py"),
        ("sync force", "tests/test_sync_force.py"),
        ("version compare", "tests/test_version_compare_android.py"),
        ("webdav sync", "tests/test_webdav_sync.py"),
        ("sync api", "tests/test_sync_api.py"),
        ("category sync", "tests/test_category_sync.py"),
        ("screen fit", "tests/test_screen_fit.py"),
        ("liquid check", "../todo-android/tools/check_liquid.py"),
    ]
    py = ROOT / "venv/Scripts/python.exe"
    py = py if py.exists() else pathlib.Path(sys.executable)
    out = []
    for name, rel in suites:
        script = (ROOT / rel).resolve()
        if not script.exists():
            out.append({"suite": name, "ok": False, "summary": "文件缺失"})
            continue
        try:
            p = subprocess.run([str(py), str(script)], cwd=str(ROOT),
                               capture_output=True, text=True, timeout=120)
            lines = [x for x in (p.stdout or "").splitlines() if x.strip()]
            summary = lines[-1] if lines else (p.stderr or "").strip().splitlines()[-1:] or [""]
            summary = summary[0] if isinstance(summary, list) else summary
            out.append({"suite": name, "ok": p.returncode == 0,
                        "summary": summary[:160]})
        except subprocess.TimeoutExpired:
            out.append({"suite": name, "ok": False, "summary": "超时 120s"})
        except Exception as exc:
            out.append({"suite": name, "ok": False, "summary": f"异常 {exc}"})
    for r in out:
        if not r["ok"]:
            RESULTS.append({"group": "测试套件", "name": r["suite"],
                            "ok": False, "detail": r["summary"], "warn": False})
        else:
            RESULTS.append({"group": "测试套件", "name": r["suite"],
                            "ok": True, "detail": r["summary"], "warn": False})
    return out


# ---------------------------------------------------------------- 主流程
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quiet", action="store_true", help="只输出失败项")
    ap.add_argument("--json", action="store_true", help="JSON 输出")
    ap.add_argument("--tests", action="store_true", help="附带跑 8 套现有对照测试")
    args = ap.parse_args()

    audit_model()
    audit_features()
    audit_webdav()
    audit_regressions()
    suite_results = run_suites() if args.tests else []

    failed = [r for r in RESULTS if not r["ok"] and not r["warn"]]
    warns = [r for r in RESULTS if r["warn"] and not r["ok"]]
    passed = len(RESULTS) - len(failed) - len(warns)

    if args.json:
        print(json.dumps({"total": len(RESULTS), "passed": passed,
                          "failed": len(failed), "warns": len(warns),
                          "suites": suite_results, "results": RESULTS},
                         ensure_ascii=False, indent=2))
    else:
        if not args.quiet:
            for r in RESULTS:
                mark = "OK  " if r["ok"] else ("WARN" if r["warn"] else "FAIL")
                print(f"{mark} [{r['group']}] {r['name']}"
                      + (f" — {r['detail']}" if r["detail"] and (r["warn"] or not r["ok"]) else ""))
        for r in failed:
            print(f"FAIL [{r['group']}] {r['name']} — {r['detail']}", file=sys.stderr)
        if not args.quiet:
            for r in warns:
                print(f"WARN [{r['group']}] {r['name']} — {r['detail']}", file=sys.stderr)
        if suite_results:
            print("\n测试套件：")
            for r in suite_results:
                mark = "OK  " if r["ok"] else "FAIL"
                print(f"  {mark} {r['suite']:18} {r['summary']}")
        print(f"\n双端巡检：{passed} 通过 / {len(warns)} 提醒 / {len(failed)} 失败（共 {len(RESULTS)}）")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
