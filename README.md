# xixiの待办清单 · 电脑版（Windows）

Windows 桌面客户端。**手机版是独立仓库**：[NiUKinGDoM/xixi-todo-app](https://github.com/NiUKinGDoM/xixi-todo-app)。
两端填同一份 WebDAV 配置即可数据互通，共用云端 `xixi-todo/todos.json` 与 `xixi-todo/categories.json`（分类定义独立同步）。
本仓库只放电脑版代码与发布资产；手机版请去 App 仓库。

## 当前版本与下载

| 平台 | 当前版本 | 下载资产 | 说明 |
|---|---|---|---|
| **电脑版（Windows）** | **v1.8.4** | [`xixi-todo-setup.exe`](https://github.com/NiUKinGDoM/xixi-todo-desktop/releases/latest/download/xixi-todo-setup.exe) | 安装包约 12 MB，无需管理员权限，约 79 MB 内存 |

> 版本清单见 [`version.json`](version.json)。详细更新说明见
> [GitHub Releases](https://github.com/NiUKinGDoM/xixi-todo-desktop/releases)。
>
> **手机版（Android）** 已拆到独立仓库 [xixi-todo-app](https://github.com/NiUKinGDoM/xixi-todo-app)，
> 版本号、APK、更新日志都在那边，本仓库不再提供手机版资产。

## 电脑版预览

**桌面小卡片**

<img src="ui/preview-mini.png" width="320" alt="桌面小组件">

**完整视图**

<img src="ui/preview.png" width="720" alt="完整视图">

**设置页**（侧边栏底部或小卡片右下角进入，更新/备份/窗口配置都在这里）

<img src="ui/preview-settings.png" width="320" alt="设置页">


---

## 与手机版的关系

两个平台**分别发版、各自独立**：

| 项目 | 本仓库（电脑版） | [xixi-todo-app](https://github.com/NiUKinGDoM/xixi-todo-app)（手机版） |
|---|---|---|
| 平台 | Windows | Android 8.0+ |
| 技术 | Python + WebView2 | Kotlin + Compose 原生 |
| 版本 | 三段式 `1.6.3` | 四段式（末位由 versionCode 进位） |
| 安装包 | `xixi-todo-setup.exe` | `xixi-todo-android.apk` |
| 更新清单 | `version.json` | `version-android.json` |
| 视觉 | 扁平化（纯色底、1px 分隔线） | Liquid 玻璃（真折射 + 手绘图标） |

两端通过 WebDAV 共用 `todos.json` 与 `categories.json`，各自带独立时间戳，配置填一样即可互通。

## 电脑版安装

从 **[Releases](https://github.com/NiUKinGDoM/xixi-todo-desktop/releases/latest)** 下载
`xixi-todo-setup.exe`，双击安装：

- 装到 `%LOCALAPPDATA%\Programs\XiXiTodo`，**不需要管理员权限**，不弹 UAC
- 自动创建开始菜单与桌面快捷方式，安装时可勾选 **开机自启动**
- 控制面板「应用和功能」里能正常卸载
- 卸载**不删数据**，待办仍留在 `%APPDATA%\xixi-todo`，重装后接着用
- **升级**：下载新安装包直接运行即可覆盖安装，待办与窗口位置都不动
- 应用内「检查更新」会直接给你 Release 里的安装包地址

装完之后从桌面/开始菜单打开即可，和普通软件一样。应用内「检查更新」
也会直接给你新安装包的下载地址。

**两种形态，一键切换：**

- **桌面小卡片**（默认，380×560）—— 无边框圆角玻璃，浮在桌面上，默认置顶。适合挂在屏幕角落随手记事。
- **完整视图**（1080×720）—— 带侧边栏、进度统计、分类导航。

点标题栏的 ⛶ 按钮在两者间切换，数据完全共用。窗口位置、尺寸、置顶状态都会记住，下次打开回到原处。

**窗口操作用的是自绘标题栏**（因为无边框窗口没有系统标题栏）：

| 操作 | 位置 |
|---|---|
| 拖动窗口 | 按住标题栏左侧空白处拖动 |
| 自动贴边 | 拖到屏幕边缘松手即吸附（开关在设置里） |
| 自由缩放 | 拖右下角的小手柄，任意尺寸；设置里也有三档预设 |
| 应用改名 | 设置 → 名称，小卡片与完整视图同时生效 |
| 收进边缘 | 点最小化就缩成贴边小条（不管窗口在哪），点小条还原；可在设置里关掉 |
| 置顶开关 | 标题栏图钉按钮（高亮＝已置顶） |
| 小卡片 ⇄ 完整 | 标题栏 ⛶ 按钮 |
| 最小化 / 关闭 | 标题栏右端两个按钮 |
| 设置 | 完整视图：左侧栏底部「设置」；小卡片：右下角小齿轮 |

- 数据保存在 `%APPDATA%\xixi-todo\todos.json`，分类定义保存在 `%APPDATA%\xixi-todo\categories.json`
- 窗口状态保存在 `%APPDATA%\xixi-todo\window.json`
- 运行日志在 `%APPDATA%\xixi-todo\app.log`
- 安装包约 12 MB，安装不依赖管理员权限。免安装运行请复制 `build/payload/xixi-todo` **整个目录**，只拷 exe 会缺运行时文件

---

## 电脑版功能

| 功能 | 说明 |
|---|---|
| 添加待办 | 输入后按 `Enter` 或点「添加」 |
| 快速语法 | 一句话自动识别，见下表 |
| 优先级 | 高 / 中 / 低，列表按优先级排序 |
| 截止日期 | 点「设置日期」选择，自动换算「今天 / 明天 / N 天后」 |
| 提醒时间 | 精确到分钟，到点弹 Windows 系统通知 |
| 重复任务 | 每天 / 每个工作日 / 每周 / 每月 / 每年，完成后自动滚到下一次 |
| 备注 | 每个任务可加补充说明，列表里折叠显示 |
| 拖拽排序 | 按住任务左侧把手上下拖，手动调整顺序 |
| 逾期高亮 | 过期未完成整行标红，标签显示「逾期 N 天」 |
| 勾选完成 | 点左侧方框切换；重复任务则滚到下一次并记录完成次数 |
| 编辑 / 删除 | 悬停任务点铅笔 / 垃圾桶图标 |
| 分类筛选 | 全部 / 今天 / 未完成 / 已逾期 / 已完成 |
| 进度统计 | 完成百分比与逾期数量 |
| 备份恢复 | 设置 → 导出备份 / 导入恢复（JSON） |
| 开机自启动 | 设置 → 启动 → 开机自启动（安装包安装时也能勾） |

### 快速添加语法

在输入框里直接写自然语言，回车即可：

| 写法 | 效果 |
|---|---|
| `明天 交报告` | 截止日期设为明天 |
| `9点开会` / `9:30 开会` | 提醒时间 09:00 / 09:30 |
| `明天9点开会` | 日期 + 时间一起识别（不用加空格） |
| `写方案 !高` | 优先级高（`!中` `!低` 同理） |
| `周会 每周` | 每周重复（`每天` `工作日` `每月` `每年` 同理） |
| `下周三 汇报` | 解析成下周三的日期 |
| `10月30日 面试` / `10-30 面试` | 指定月日，已过则顺延到明年 |
| `明天9点 客户拜访 !高 每天` | 全部组合，一次设置完 |

输入框下方会实时显示解析结果（蓝色小标签），所见即所得。

### 重复任务怎么算

点勾选框时不会把任务标成已完成，而是把截止日期推到下一个周期、继续留在列表里，同时 `doneCount` 加一。

- 从**原截止日期**往后推，一路推到「今天或之后」，不会积压一串过期实例
- 每月 31 号遇到小月会压到月末（1/31 → 2/28）
- 「每个工作日」自动跳过周六日

### 快捷键

- `Enter` — 在输入框内快速添加
- `Ctrl + Enter` — 任意位置快速添加
- `Esc` — 关闭编辑弹窗 / 菜单

---

## 电脑版检查更新

软件打开约 1 秒后自动检查一次新版本。有新版本会直接弹出更新说明（同一版本一天只弹一次），
错过的话设置按钮上会留一个小红点。点 **设置 → 检查更新** 可随时手动检查。

### 更新源

版本信息放在仓库根目录的 `version.json`。四个清单源**并行请求，取版本号最高的那份**，
不按固定顺序 —— 镜像缓存新旧不一，串行「第一个成功就用」会一直读到旧版本：

| 源 | 说明 |
|---|---|
| `ghfast.top/...raw...` | 缓存最松，发版后基本立刻生效 |
| `gh-proxy.com/...raw...` | 备用反代，偶尔缓存旧清单 |
| `cdn.jsdelivr.net/gh/...` | 国内快，但对 `@main` 最长缓存 12 小时 |
| `raw.githubusercontent.com` | 官方源，国内常被拦，兜底 |
| GitHub Releases API | 不走缓存，只有版本号，用来兜住所有反代都过期的情况 |

**下载链接**（`version.json` 里的 `downloads`）用的是另一套顺序，因为实测发现：

- jsDelivr 出于安全策略**不代理 exe**（返回 403）
- GitHub raw 对大文件在国内常返回 502

所以下载走 `version.json` 里的 `downloads.mirrors`：ghfast / gh-proxy / ghproxy.net /
github.moeyy.xyz / gh.llkk.cc / GitHub 官方，六路并行探速后挑最快的那个下。

全部源都失败只会提示「检查失败，请检查网络」，不影响正常使用。

### 发新版本的步骤（每次改完必须走完）

**版本号不升 = 老用户永远收不到更新**，这一步最容易漏。

1. 改 `app.py` 的 `VERSION` 和 `version.json` 的 `version` / `date` / `notes`。
   **`notes` 必须按「【新增】/【修复】/【优化】」分类写**，每条以 `- ` 开头。
   GitHub Release 正文用 Markdown 标题 `## 新增` / `## 修复` / `## 优化`，
   本文件的更新日志用 `### 版本` + `- **新增**：`，三处分类保持一致
2. 打包两步：`venv\Scripts\python build.py` → `build_installer.py`
3. 跑全部测试：`run_tests.bat`（前端 + 窗口 + 后端 + 集成）
4. `git add -A` → commit → push
5. 创建 Release（tag = `v版本号`），上传安装包为**固定资产名** `xixi-todo-setup.exe`
6. 清 jsDelivr 缓存：
   `curl "https://purge.jsdelivr.net/gh/NiUKinGDoM/xixi-todo-desktop@main/version.json"`
7. 复核远程 `version.json` 和 `releases/latest` 都已是新版本

资产名保持固定，配合 `releases/latest/download/xixi-todo-setup.exe`，
以后发版不用改下载地址。安装包只在 Release 发布，不进仓库。

推上去后，已经装了旧版的用户在下次打开时就会收到更新提示。

> 注意：`version.json` 的 `downloads` 指向 **Release 资产**
> （`releases/latest/download/xixi-todo-setup.exe`），带 gh-proxy / ghfast 加速前缀。
> 仓库里**不再存二进制**，克隆体积不会随版本膨胀。
>
> `dist` 只是本地构建产物，已加入 `.gitignore`。便携版已经取消 ——
> 两个入口容易误点，而且便携版和安装版共用同一个数据目录，双开容易互相覆盖。

---

## 更新日志

### v1.8.4
- **新增**：小窗顶栏整条改为悬浮椭圆胶囊横条（标题、计数与四个按钮都收进胶囊）；小窗分类标题改为椭圆胶囊横条，去掉生硬通栏长方形底色
- **优化**：分类胶囊、计划分段与顶栏计数统一椭圆样式
- **修复**：系统开启「减少动画」时保留设置开关圆钮的滑移反馈

### v1.8.3
- **新增**：按 720p / 1080p / 2K / 4K 屏幕工作区自适应迷你卡片与完整视图尺寸，窗口不盖任务栏、大屏适度放大
- **优化**：补 720p 矮屏与大屏宽屏响应式布局，设置页与日历随窗口高度自适应
- **修复**：系统开启「减少动画」时保留设置开关圆钮的滑移反馈

### v1.8.2
- **新增**：分类定义纳入 WebDAV 云端同步（`categories.json` + `categories.meta.json`），与待办各自独立时间戳判新旧，手机与电脑的新增/重命名/改色/删除分类自动互通
- **优化**：分类改动 2 秒防抖同步、关窗前补推；手动上传/下载一键同步待办与分类；云端分类格式统一去重与非法色过滤
- **修复**：分类胶囊转义用户自定义名称；强制下载取消防抖定时器避免旧快照反推；云端分类更新后筛选态与下拉框即时刷新；待办分类名长度上限统一为 12 字

### v1.8.1
- **新增**：设置「视图」分区新增「分类管理」，支持新增/重命名/改色/删除分类，删除后该分类下待办归入第一项
- **优化**：年视图按高度贪心分列消除大片空白；月份胶囊头对齐手机端样式
- **修复**：年视图点月份卡头下钻不再误触任务行；分类删除后清除残留筛选态

### v1.8.0
- **新增**：设置「视图」分区新增「卡片视图」开关，开启后切换卡片式首页（星标 / 计划 / 已完成），侧栏导航同步换成三段菜单；关闭时完整保留原界面
- **新增**：新增「分类功能」开关，待办可归入 8 类，添加与编辑弹窗支持分类选择，双端 WebDAV 同步不丢字段
- **新增**：卡片视图支持分类胶囊筛选、两列卡片瀑布流、周/月/年/全部四种日历视图与已完成页，任务行复用原列表组件
- **优化**：卡片视图沿用原桌面玻璃材质、配色、圆角与字号，只换布局不换设计语言
- **修复**：卡片视图与分类开关状态随窗口状态持久化，重启后保持

### v1.7.1
- **优化**：后台降频 —— 收起成贴边小条时停止云同步轮询与状态检查的网络请求，展开后立刻补一次同步
- **优化**：换电脑后重建打包环境，安装包重新编译

### v1.7.0
- **优化**：换电脑后重建打包环境，安装包重新编译，功能与 v1.6.9 一致
- **优化**：集成测试改为显式等待 JS 桥接就绪，环境不兼容时给出明确提示、不再误报功能失败
- **优化**：校正 README 中测试项数与安卓最低系统版本（API 24）的描述
- **修复**：双端一致性巡检更新手机端顶栏计数断言，对齐 v1.0.4.7 起移除「未完成 N」计数框的设计

### v1.6.9
- **新增**：隐藏任务栏图标时，右下角托盘图标随窗口常驻，随时可唤出
- **优化**：托盘图标创建幂等，重复调用不会叠出多个图标
- **修复**：修好 v1.6.8 隐藏任务栏图标后托盘图标没跟上、导致找不到程序的问题

### v1.6.8
- **新增**：隐藏 Windows 任务栏图标 —— 待办只在右下角托盘显示，点托盘图标唤出；设置页「窗口」组可随时切回
- **优化**：任务栏显示偏好写入窗口状态，重启后保持；新开关沿用现有玻璃开关样式
- **修复**：解决待办图标一直挂在 Windows 任务栏、看着碍眼的问题

### v1.6.7
- **新增**：云同步每 20 秒自动检查云端 —— 手机上改了待办，桌面端开着就能自动跟上，不用再手动点「从云端下载」
- **优化**：手机版更新清单同步到 v1.0.4.8，桌面用户不会被引导下载旧 APK
- **修复**：重装后设置页云同步账号密码框空白（配置没丢，是打开时没重读）；密码框恢复圆点回显；桥接未注入时空结果不再覆盖已填内容

### v1.6.6
- **修复**：重装后设置页云同步的邮箱账号、密码框全空 —— 配置其实完好，是打开设置页时没重新读取，现在每次打开都重读
- **修复**：密码框恢复回显（显示为圆点），不再因为留空被误认为密码丢了
- **修复**：桥接还没注入时读到空配置会清掉输入框，现在空结果不再覆盖已填内容

### v1.6.5
- **新增**：设置页「更新日志」入口，离线也能看每个版本改了什么
- **优化**：打开 exe 自动检查更新更可靠 —— 两条启动路径都会触发、只查一次，延迟从 1.2 秒缩到 0.6 秒，读失败自动重试两次
- **优化**：云同步四个按钮精简成两个字：保存 / 测试 / 拉取 / 上传

> 完整历史见 [GitHub Releases](https://github.com/NiUKinGDoM/xixi-todo-desktop/releases)。

## 视觉：扁平布局 + 玻璃材质

**布局是扁平的**：侧边栏与主区之间只有一条分隔线，不做浮起来的卡片式面板。
层次靠三样东西：浅色底（`#eef1f8`）、白色表面、1px 发丝线（`#e6eaf2`）。
强调色 `#2f6bff` 只用在主按钮、选中态、开关打开态。

**材质是玻璃感的**：

- 背景层有四团缓慢漂移的极光色斑（`.bg-orb`），给折射提供内容
- 主区顶部的 `.hero` 用 SVG 滤镜 `lgRefract` 做位移 + 三通道色散，模拟真折射
- 卡片与面板用 `backdrop-filter` 磨砂，配内描边高光
- 窗口圆角交给 Windows 11 的 DWM 绘制（抗锯齿、带系统投影），老系统才退回 GDI 区域

小卡片里会停掉极光动画 —— 常驻的高斯模糊重绘是掉帧主要来源。
系统开了「减少动画」时，所有过渡会自动压到 1ms。

---

## 从源码重新构建

```bash
# 1. 准备环境（只需一次）
python -m venv venv
venv\Scripts\pip install pywebview pyinstaller pillow

# 2. 生成图标（改了配色才需要）
venv\Scripts\python make_icon.py

# 3. 打包应用本体（中间产物，不直接发布）
venv\Scripts\python build.py
# 产物：build\payload\xixi-todo.exe

# 4. 打包安装包（需要 Inno Setup 6）
winget install JRSoftware.InnoSetup
venv\Scripts\python build_installer.py
# 产物：dist\xixiの待办清单-安装包.exe
```

安装包脚本由 `build_installer.py` 现场生成（版本号从 `version.json` 读），
中文界面靠 `installer/ChineseSimplified.isl`，不依赖系统语言。

### 开发时快速预览

```bash
# 直接开界面（数据走 localStorage，不落盘）
start ui\index.html

# 跑完整桌面壳（真实 WebView2 + 真实数据）
venv\Scripts\python app.py
```

---

## 测试

```bash
run_tests.bat
```

两套测试：

| 测试 | 覆盖 | 数量 |
|---|---|---|
| `tests/smoke.js`（Chrome headless 注入） | 增删改查、快速语法、筛选排序、统计、重复周期、设置页、拖拽排序（真实事件）、动画与脏数据容错 | 151 项 |
| `test_window.py`（无需 GUI） | 模式切换、位置快照、置顶、状态落盘、屏幕边界、收起/展开、自启动注册表守卫 | 66 项 |
| `test_features.py`（无需 GUI） | 文件存储、备份导出/导入、提醒判定与宽限期、更新日期键 | 43 项 |
| `test_integration.py`（真实 WebView2） | Store 读写、损坏数据容错、JS↔Python 桥接、启动加载、交互后落盘 | 9 项（含 1 项桥接就绪检查） |

合计 **269 项**。集成测试退出码：`0` 全过 / `1` 功能失败 / `2` 环境未就绪（WebView2 与 pywebview 不兼容，JS 未注入，桥接断言未执行，功能代码未经此测试验证）。

实测记录（2026-12-19）：本机 Edge WebView2 Runtime 159 下 JS 注入不工作（页面 HTML 返回 200，但 `js_api` / `load_todos` 零调用，连内联 `<script>` 都不执行）。已穷举验证：

- pywebview `6.2.1 / 6.1 / 5.4` 三个版本均失败；
- 清理残留进程、独立 `storage_path`、远程调试端口均无效；
- 换 `gui='mshtml'`：`loaded` 事件正常、桥接可通，但 IE 内核跑不了现代前端（DOM 为 0）；
- 下载微软官方**固定版 Runtime 151**（SHA-256 与官方一致）后用 `WEBVIEW2_RUNTIME_PATH` / `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` 指定，均报 `Couldn't find a compatible Webview2 Runtime installation`（固定版在本机初始化失败）。

**结论**：这是 pywebview 事件通知机制与本机 WebView2 的兼容问题，连最简内联 HTML 都复现，与本项目代码无关。降级 pywebview、换固定版 Runtime 都无效，主环境保持 6.2.1。此环境下集成测试的桥接断言无法执行（退出码 2）；功能请通过前端 smoke（Chrome headless）与双端巡检验证。换台 WebView2 正常的机器即可跑通该集成测试。

另有 `tests/gui_*.py` 一组真实窗口探针：交互巡检、按钮命中、
文件对话框、动效量化、性能基线、开关状态同步、含 GUI 的更新/安装流程等。

### 双端一致性与 Bug 巡检

一个入口检查电脑版与手机版是否对齐，并扫已知坑位：

```bash
python tests/parity_audit.py            # 静态巡检（76 项：模型/功能/WebDAV/回归；加 --tests 共 84 项）
python tests/parity_audit.py --tests    # 附带跑 8 套现有对照测试（推荐）
python tests/parity_audit.py --json     # 机器可读输出，便于 CI
```

检查四类问题：

| 类别 | 覆盖 |
|---|---|
| 数据模型 | Todo 字段两端齐全、手机 `toJson` 13 字段不丢、核心字段可序列化 |
| 功能开关 | 快速语法 13 条规则、筛选三档、优先级三档、重复五档、增删改查/置顶/备份 |
| WebDAV 契约 | 文件名/meta/时间戳/Basic 认证/PROPFIND、301 兼容、覆盖前备份、force 下载、meta=0 保护 |
| 已知 bug 回归 | 版本号公式与清单一致、callApi 数组展开、自绘弹窗、保存失败看返回值、日志格式、截图不落桌面、Liquid 依赖 |

退出码：`0` = 无失败（允许 WARN 提醒），`1` = 有失败项。`--tests` 把所有
`test_*parity.py` 串起来跑，任何一套失败都会让退出码非零。

界面截图与真实窗口抓图：

```bash
venv\Scripts\python tests\grab_window.py out.png   # 抓运行中的窗口
```

---

## 项目结构

电脑版源码在本目录，手机版源码在同级 `../todo-android/`。

```
todo-glass/
├── app.py                 桌面壳：窗口形态、数据持久化、单实例锁、到期提醒
├── build.py               PyInstaller 打包脚本
├── build_installer.py     生成 Inno Setup 脚本并编译安装包
├── installer/             安装包模板（setup.iss 自动生成）与中文语言包
├── make_icon.py           图标生成（多尺寸 ICO，4x 超采样）
├── test_integration.py    真实 WebView2 数据集成测试
├── test_window.py         窗口形态逻辑测试（无需 GUI）
├── test_features.py       备份/提醒等后端逻辑测试（无需 GUI）
├── run_tests.bat          一键回归测试
├── ui/
│   ├── index.html         界面结构 + SVG 折射滤镜定义
│   ├── styles.css         材质体系、迷你/完整两套布局
│   ├── app.js             业务逻辑、快速语法解析、渲染、桥接、窗口控制
│   ├── app.ico            应用图标
│   ├── preview-mini.png   小卡片预览
│   ├── preview.png        完整视图预览
│   └── preview-settings.png 设置页预览
├── tests/
│   ├── smoke.js           前端冒烟测试用例（151 项）
│   ├── make-test.js       生成注入测试副本
│   ├── gui_audit.py       真实窗口交互一条龙巡检
│   ├── gui_perf.py        列表渲染性能基线
│   ├── gui_motion.py      动效量化（进场/退场/滚动复位）
│   ├── gui_hit.py         按钮真实命中检查
│   ├── gui_dialog.py      文件对话框可用性
│   ├── gui_statesync.py   开关连点与更新包复用
│   └── gui_shot2.py       视觉验收截图
└── dist/
    └── xixiの待办清单-安装包.exe  ← 本地构建产物（不进仓库，上传到 Release）
```

---

## 技术要点与坑位记录

1. **必须传普通文件路径，不能传 `file://`**
   pywebview 的 `is_local_url()` 对 `file://` 返回 False，本地静态服务器不会启动，而 JS API 桥接走的是该服务器的 `/js_api/{uid}` POST 路由。用 `file://` 会导致**数据完全无法保存**。

2. **启动时序**
   `app.js` 作为页面普通脚本执行时，pywebview 尚未注入 `window.pywebview`。若只在桥接存在时才监听 `pywebviewready`，会永久错过事件、只读到空的 localStorage。正确做法：先启动一次，桥接就绪后再启动一次，并用序列号防止旧结果覆盖新结果。

3. **`hidden` 属性会被组件 `display` 覆盖**
   `.modal-mask { display: grid }` 的类选择器优先级高于浏览器默认的 `[hidden] { display: none }`，导致弹窗永远显示。需要显式写 `[hidden] { display: none !important }`。

4. **CSS 同特异性规则按顺序覆盖**
   `.tag-overdue` 与 `.tag-date` 特异性相同，后者在后声明会覆盖前者，导致逾期红色不生效。把逾期规则移到后面。

5. **嵌套 `backdrop-filter` 失效**
   祖先元素有 `backdrop-filter` 时，子元素的滤镜只能采样父层内部内容，折射会消失。所以折射只挂最外层面板。

6. **Windows 通知**
   通过 PowerShell 调 `Windows.UI.Notifications`，无需安装 win10toast 等第三方库。
   要检查子进程返回码：以前无条件当成功，通知没弹出来也毫无日志。

7. **无边框窗口的尺寸会少一圈边框**
   pywebview 在 Windows 上先按「带边框」的 Size 设置窗口，之后才切成无边框，导致客户区少掉边框厚度（380×560 实际变成 364×521）。必须在 `shown` 事件里再 `resize` 一次拉回设计尺寸。

8. **展开大窗口会跑出屏幕**
   小卡片贴在右下角时，按原位置展开 1080×720 会有一半在屏幕外。切换模式后必须按新尺寸重新钳制坐标（`clamp_to_screen`），并把钳制后的位置写回状态。

9. **无边框窗口没有系统标题栏**
   拖动、最小化、关闭全部要自己做：拖拽区用 `.pywebview-drag-region`（`DRAG_REGION_DIRECT_TARGET_ONLY = False` 时区内子元素也会触发拖动，所以窗口按钮必须放在拖拽区**外面**）；最小化/关闭通过 js_api 调 `window.minimize()` / `window.destroy()`。

10. **单实例锁不要写在模块顶层**
    否则任何 `import app` 的测试都会被锁挡住直接退出。收进函数、只在 `main()` 里调用。

11. **圆角不要用 SetWindowRgn**
    窗口区域是**二值遮罩**，没有抗锯齿。22px 圆角裁出来能清楚看到一格格的阶梯。正确做法是 Windows 11 的 `DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND)`：由系统合成器绘制，边缘抗锯齿、还自带投影，代价是半径由系统决定，不能自定义。同时要 `SetWindowRgn(hwnd, None, True)` 清掉历史区域，否则两套裁切会叠加。
    另外 `transparent=True` 在 WebView2 上并不真的生效（窗口底色仍是不透明浅灰，只在页面留白的地方露出一圈白边），所以别指望它做圆角——但 `shadow=True` 必须开，它决定 pywebview 是否走 DWM 渲染策略，而这是原生圆角生效的前提。真透明的三种方案都试过了，结论见文末第 24 条。

12. **窗口区域与页面圆角不能同时画**
    窗口本身不透明，若页面再画一次 `border-radius`，圆角与窗口边界之间的那块就会露出页面底色，形成缺口。要么全交给系统，要么全交给页面。

13. **中文输入不带空格**
    快速语法的正则一开始用 `(?=\s|$)` 作边界，结果「明天9点开会」完全解析不出来。中文用户不会在词之间敲空格，所以边界必须放宽到「空格 / 数字 / 行尾 / 非 ASCII 字符」。

14. **解析顺序会互相破坏**
    必须先解析日期再解析时间：日期被替换成空格后，时间正则才有分隔符可用；反过来「明天9点」里的时间会先被漏掉。

15. **js_api 的多参数调用**
    `callApi(name, arg)` 只透传一个参数，像 `resize_window(w, h)` 这种两参接口会被截断成单参，静默失败、什么都不发生。改成传数组并用 `apply` 展开。

16. **WebView2 没有 window.prompt**
    重命名这类需要输入的地方不能用 `prompt()`；`confirm()` 各版本行为也不一致。统一换成自绘弹窗（Promise 化），顺带还能统一视觉。

17. **别在 js_api 回调里改 WinForms 属性**
    收起成 20px 小条要先解除窗口最小尺寸限制。直接写 `form.MinimumSize` 时：
    调**小**没事（不触发尺寸变化），调**大**会让 WinForms 走 `Invoke` 回 UI 线程，
    而 js_api 回调本来就在非 UI 线程 —— 直接死锁，没有异常、没有日志，页面永远等不到返回。
    最终方案是创建窗口时就把 `min_size` 设成 `(1,1)`，最小尺寸由业务代码自己钳制。

18. **拖动结束的事件要自己造**
    pywebview 的 `moved` 在拖动过程中持续触发，没有「松手」事件，而且原生拖拽会把鼠标捕获交给系统，页面收不到 `mouseup`。用防抖解决：每次移动重置一个 0.45s 定时器，到期才算拖完，此时再做边缘吸附。

19. **提醒要设宽限期**
    到点提醒如果无条件补发，晚上 11 点打开应用会被早上 9 点的提醒轰炸。现在超过 6 小时只把去重键记录进 `notified.json`、不弹窗，避免陈旧打扰。

20. **提醒去重键必须带日期**
    键只用 `任务id|截止日期` 的话，逾期任务提醒过一次就永远不响了。
    现在逾期键带当天日期（`id|due|overdue|今天`），每期/每天都能正常触发。

21. **headless 里点下载链接会挂死**
    测试备份导出时 `a.click()` 触发真实下载，Chrome 卡住不返回。测试里把 `URL.createObjectURL` 和 `HTMLAnchorElement.prototype.click` 打桩掉即可。

22. **程序化改窗口会触发 moved，刚展开就被吸回边上**
    展开贴边小条、切尺寸、切模式都会 `resize` / `move`，pywebview 照样抛 `moved` 事件，
    防抖 0.45 秒后自动贴边就把窗口拽回屏幕边 —— 用户看到的是「点展开之后窗口自己跑了」。
    解法：这类程序化操作调用 `_mute_snap()`，在 1 秒内跳过自动贴边；拖动结束的吸附照常。

23. **冷启动不能沿用「收起」状态**
    收起态（20×104 的贴边小条）只适合当前会话。上次如果是收起状态退出、甚至被强杀，
    再启动就会变成屏幕边一条 20px 的缝。`load_state()` 里直接把它重置为 False。

24. **真透明在 WebView2 上走不通**
    色键打洞（`WS_EX_LAYERED` + `LWA_COLORKEY`）能让桌面真透出来、字也清楚，
    但分层窗口的命中测试不再包含 WebView2 内容 —— 整个窗口点不动。
    DWM 亚克力在 WebView2 上不渲染，`transparent=True` 只露出一圈浅灰白边。
    代码里留了函数和结论注释，别再接回去。

25. **别在 js_api 回调里等文件对话框以外的同步 UI 操作**
    导出/导入的文件对话框实测不会死锁（UI 线程仍在跑消息循环），
    但置顶/改名/最小化这类直接改 WinForms 属性的会 —— 一律走 `user32`。

26. **保存失败不能只看 `.catch()`**
    pywebview 把 Python 返回值原样传回来，写盘失败时是 `False` 而不是 rejection。
    只挂在 `.catch()` 上会静默吞掉，用户以为存上了其实没存。关窗也要先等保存完成再退出。

---

## 系统要求

- Windows 10 1809 及以上 / Windows 11
- 需要 Microsoft Edge WebView2 运行时（Windows 11 自带；Windows 10 通常随 Edge 安装）
- 若提示缺少 WebView2，可从微软官网下载「WebView2 Runtime」安装包
