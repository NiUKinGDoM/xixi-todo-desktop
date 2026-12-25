"""分类定义云端同步端到端测试 —— 假 DAV + 真 Api，不碰用户数据。

覆盖：
- categories.json / categories.meta.json 与手机端同一套契约
- 首次同步把本地分类推上云（云端无分类文件）
- 云端分类更新后拉回本地并报 catChanged
- 本地分类更新后反推云端，不被待办同步覆盖
- 手动强制下载（force=1）用云端覆盖本地
- sync_push 同时推待办与分类
- 非法分类数据归一化（重名/非法颜色/超长名）
"""
import base64
import json
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import app as appmod  # noqa: E402
import webdav_sync as w  # noqa: E402

STORE: dict[str, bytes] = {}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _auth_ok(self):
        raw = self.headers.get("Authorization", "")
        if not raw.startswith("Basic "):
            return False
        try:
            u, p = base64.b64decode(raw[6:]).decode().split(":", 1)
        except Exception:
            return False
        return u == "test@example.com" and p == "app-password"

    def _reply(self, code, body=b""):
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_MKCOL(self):
        self._reply(201 if self.path.count("/") == 2 else 405)

    def do_PROPFIND(self):
        self._reply(207, b"<D:multistatus/>") if self._auth_ok() else self._reply(401)

    def do_PUT(self):
        if not self._auth_ok():
            return self._reply(401)
        n = int(self.headers.get("Content-Length", "0"))
        STORE[self.path] = self.rfile.read(n)
        self._reply(201)

    def do_GET(self):
        if not self._auth_ok():
            return self._reply(401)
        if self.path not in STORE:
            return self._reply(404)
        self._reply(200, STORE[self.path])


def main():
    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/dav"

    tmp = Path(tempfile.mkdtemp(prefix="xixi-cat-sync-test-"))
    store = appmod.Store(tmp / "todos.json")
    api = appmod.Api(store, {"window": None}, {})
    api._sync_cfg = w.SyncConfig(url, "test@example.com", "app-password")
    cat_url = f"/dav/xixi-todo/{w.CAT_FILE_NAME}"
    cat_meta_url = f"/dav/xixi-todo/{w.CAT_META_NAME}"

    passed = 0
    failed = []

    def check(name, cond, detail=""):
        nonlocal passed
        if cond:
            passed += 1
            print(f"OK   {name}")
        else:
            failed.append(name)
            print(f"FAIL {name} :: {detail}")

    def j(raw):
        try:
            return json.loads(raw or "{}")
        except Exception:
            return {}

    def cloud_cats():
        return json.loads(STORE[cat_url].decode("utf-8"))

    # 1. 默认分类 + 归一化
    check("默认分类 8 项", len(j(api.load_categories())) == 8)
    check("非法分类回退默认", appmod.normalize_categories("bad") == appmod.DEFAULT_CATEGORIES)
    norm = appmod.normalize_categories([
        {"name": "  工作  ", "color": "#D64BD6"},
        {"name": "工作", "color": "#999999"},          # 重名丢掉
        {"name": "很长的分类名称超过十二个字", "color": "#4B82DC"},
        {"name": "坏色", "color": "red"},              # 非法颜色丢掉
    ])
    check("归一化去重/截断/过滤颜色",
          len(norm) == 2 and norm[0]["name"] == "工作" and len(norm[1]["name"]) == 12, norm)

    # 2. 首次同步：云端无分类文件 → 本地分类推上云
    api.save_categories(json.dumps([
        {"name": "收集箱", "color": "#4B82DC"},
        {"name": "本地独有", "color": "#F39942"},
    ], ensure_ascii=False))
    r = j(api.sync_pull("0"))
    check("首次同步推分类上云", cat_url in STORE and cat_meta_url in STORE, list(STORE))
    check("云端分类内容一致", [c["name"] for c in cloud_cats()] == ["收集箱", "本地独有"], cloud_cats())
    check("本地分类时间戳已写", w.read_cat_meta(tmp) > 0)
    check("无待办变更时不误报 changed", not r.get("changed"))

    # 3. 云端分类更新 → 拉回本地并报 catChanged
    cloud_new = [
        {"name": "收集箱", "color": "#4B82DC"},
        {"name": "云端新分类", "color": "#4CCB78"},
    ]
    STORE[cat_url] = json.dumps(cloud_new, ensure_ascii=False).encode("utf-8")
    STORE[cat_meta_url] = json.dumps(
        {"updatedAt": w.read_cat_meta(tmp) + 1000, "device": "android"}).encode("utf-8")
    r = j(api.sync_pull("0"))
    check("云端分类更新被拉回", r.get("catChanged") is True, r)
    check("本地分类已更新",
          [c["name"] for c in j(api.load_categories())] == ["收集箱", "云端新分类"],
          api.load_categories())

    # 4. 本地分类更新 → 反推上云（待办同步不能覆盖它）
    api.save_categories(json.dumps([
        {"name": "收集箱", "color": "#4B82DC"},
        {"name": "桌面改名", "color": "#D64BD6"},
    ], ensure_ascii=False))
    # 模拟设备时间正常前进（保证本地改动比云端更新）
    w.write_cat_meta(tmp, w.read_cat_meta(tmp) + 5000)
    store.save([{"id": "x1", "title": "待办", "done": False, "category": "桌面改名"}])
    j(api.sync_push())
    check("本地分类反推上云", [c["name"] for c in cloud_cats()] == ["收集箱", "桌面改名"], cloud_cats())
    check("待办与分类各自独立 meta",
          json.loads(STORE[f"/dav/xixi-todo/{w.META_NAME}"].decode())["updatedAt"] > 0
          and json.loads(STORE[cat_meta_url].decode())["updatedAt"] > 0)

    # 5. 手动强制下载用云端覆盖本地
    cloud_force = [{"name": "只有云端", "color": "#9B8CE8"}]
    STORE[cat_url] = json.dumps(cloud_force, ensure_ascii=False).encode("utf-8")
    STORE[cat_meta_url] = json.dumps(
        {"updatedAt": int(time.time() * 1000) + 9000, "device": "android"}).encode("utf-8")
    r = j(api.sync_pull("1"))
    check("强制下载覆盖本地分类", r.get("catChanged") is True, r)
    check("覆盖后本地与云端一致",
          [c["name"] for c in j(api.load_categories())] == ["只有云端"], api.load_categories())

    # 6. 强制下载时取消防抖定时器
    api._schedule_cat_push()
    check("防抖定时器已设", api._cat_push_timer is not None)
    j(api.sync_pull("1"))
    check("强制下载取消防抖定时器", api._cat_push_timer is None)

    api._cancel_timer("_push_timer")
    api._cancel_timer("_cat_push_timer")
    server.shutdown()
    print(f"\n通过 {passed} / {passed + len(failed)}")
    if failed:
        print("失败:", failed)
        sys.exit(1)


if __name__ == "__main__":
    main()
