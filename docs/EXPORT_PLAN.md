# 多平台导出与发布方案（EXPORT_PLAN）

> 对应架构草案第 5 节、决策 #6、#13、#14、#23、#48–#50。
> 目标：在 `narrative_studio` 工作台内，将任意已校验通过的游戏工程一键编译并导出到 **Web / 云平台**、**桌面客户端（Windows / macOS，Tauri）** 与 **小游戏平台（微信小游戏 / 抖音小游戏）**，各平台共享同一套内核、运行时与内容包格式，素材策略按平台可配置。

---

## 1. 整体架构与分层

```
工作台工程（studio_workspace/<dir>）
  │  project.yaml · characters/ · flows/ · assets.yaml · media/
  ▼
① 编译与校验（@studio/exporter）
  ├─ 运行内核与模块校验（有 error 阻断导出；warning 与占位素材列出提示）
  ├─ 编译为平台无关的 bundle.json（内含自动计算的 contentHash）
  └─ 生成素材发布清单 media-manifest.json（按所选素材模式决定随包 / 远端 / 混合）
  ▼
② 通用运行时（@studio/runtime）
  ├─ Session 会话管理：自动存档（每步写入）、种子与动作记录、状态快照
  ├─ 跨周目永久档案：已解锁章节、已见结局、已走分支树、探索度
  ├─ 旧存档兼容（决策 #48）：按 contentHash 校验，尽量重放与字段容错
  └─ PlatformAdapter 接口：存档存储、素材地址解析、音视频播放、生命周期
  ▼
③ 正式播放器（apps/player）
  ├─ 复用 @studio/kernel + @studio/modules + @studio/runtime
  ├─ 适配工程画面比例（9:16 / 16:9 等）、章节菜单、剧情分支树与回溯、限时选择设置
  └─ 不包含任何编辑器调试入口（无修改变量、无跳过未读剧情、无清除全部数据）
  ▼
④ 平台适配器与打包（@studio/exporter/targets/*）
  ├─ web-static   纯静态 Web 包（itch.io / Cloudflare Pages / Vercel / Nginx）
  ├─ web-server   自托管 Web 包（带可编辑 config.js、Nginx / Docker 模板，对接 TOS 签名服务）
  ├─ desktop      标准 Tauri 工程包（Windows / macOS，支持本机有环境时一键构建 .exe / .msi）
  ├─ wechat-game  原生微信小游戏工程包（可直接导入微信开发者工具）
  └─ douyin-game  原生抖音小游戏工程包（可直接导入抖音开发者工具）
```

### 依赖边界补充（同步进 `ENGINEERING.md` 与 `eslint.config.js`）

| 新增包 / 应用 | 可以依赖 | 禁止 |
|---|---|---|
| `packages/runtime` | `kernel`、`modules` | React、Node API、浏览器专属 API（IO 全部通过 `PlatformAdapter` / `KeyValueStore` 注入） |
| `packages/exporter` | `kernel`、`modules`、`project`、Node API | React、浏览器 API |
| `apps/player` | `kernel`、`modules`、`runtime`、React | Node API、`@studio/project`、`@studio/server` |
| `apps/server` | 原有依赖 + `exporter` | 读写工作区与导出目录以外的文件 |

---

## 2. 内容包格式与内容哈希

导出时由 `@studio/exporter` 将工程 YAML 编译为单一 JSON 文件 `bundle.json`：

```json
{
  "formatVersion": 1,
  "engineVersion": "0.1.0",
  "contentHash": "sha256:...",
  "builtAt": "2026-12-06T13:30:00+08:00",
  "project": { "id": "...", "name": "...", "version": "1.0.0", "screen": { "width": 720, "height": 1280 } },
  "raw": { "...校验通过的工程原始结构（项目配置、角色、剧情图、素材表）..." },
  "media": {
    "mode": "bundled | remote | hybrid",
    "remoteBase": "https://media.example.com/media",
    "entries": {
      "bg_001": { "file": "bg/room.jpg", "kind": "image", "delivery": "bundled | remote", "size": 123456 }
    }
  }
}
```

- `contentHash`：对规范化排序后的 `raw` JSON 计算 SHA-256（取前 16 位十六进制展示，完整值用于比对），内容有任何语义变化都会自动改变，不再依赖手写版本号。

---

## 3. 素材分发策略（按平台可配置）

每个目标平台有默认推荐策略，作者在导出界面也可覆盖：

| 模式 | 行为 | 适用场景 |
|---|---|---|
| `bundled`（全量随包） | 将工程 `media/` 下已登记的正式素材全部打进导出包 | 桌面客户端（Tauri / Steam）、离线试玩、小体积 itch.io |
| `remote`（全量在线） | 不打入素材文件，运行时从 `remoteBase`（如 TOS 签名服务或 CDN）加载 | 微信/抖音小游戏（主包 4MB 限制）、视频体积大的 Web 站 |
| `hybrid`（混合模式） | 图片与小音频随包（可配阈值，默认 ≤ 2MB），视频与大音频走 `remoteBase` | 公网自托管 Web、兼顾首屏速度与包体大小 |

- **占位素材处理**：导出前检查会列出仍处于「占位」状态的素材。默认允许带占位导出（方便内部测试，播放器按占位卡显示），正式发布可勾选「禁止包含未完成占位素材」作为硬校验。
- **安全守卫**：任何平台导出包严禁包含 `.env`、密钥、`.trash/` 回收站文件或未登记在 `assets.yaml` 里的杂项文件。

---

## 4. 旧存档兼容规则（决策 #48，收口 #13）

采用**「尽量兼容」**策略，分两层处理：

1. **跨周目永久档案（Profile）**：
   - 记录已解锁章节、已见结局、已探索分支/节点、玩家设置（如限时选择放宽/关闭、音量）。
   - 版本更新后**始终保留**；读取时过滤已删除的章节/节点/结局 ID，新增字段按默认值补齐。
2. **进行中的周目存档（Run Save）**：
   - 存档内同时保存：`contentHash`、`seed`、`actions[]`、以及最近一次关键检查点快照（如本章进入时的完整状态快照，与决策 #41 一致）。
   - 启动时若 `save.contentHash === bundle.contentHash`：正常按 `seed + actions` 确定性重放恢复。
   - 若 `contentHash` 发生变化：
     1. 先尝试用新内容按原 `actions` 重放（对变量与模块状态做容错清洗：认不出的字段丢弃、缺少的字段补初始值）；
     2. 若重放中途因节点删除/选项变更失败，回退到**当前章入口快照**（或上一个有效检查点），以非打扰弹窗告知玩家「游戏内容已更新，已为你定位到本章开头继续」；
     3. 若工程未启用章节或入口已彻底失效，则提示玩家「游戏版本已更新，当前周目无法继续」，保留跨周目解锁记录并引导开启新周目。

---

## 5. 各目标平台详细设计

### 5.1 Web / 云平台（第 1 段）

提供两个预设导出目标：

1. **`web-static`（纯静态包）**：
   - 产物：`index.html`、`assets/`（播放器 JS/CSS）、`bundle.json`、`config.js`、可选 `media/`（当模式为 `bundled` 或 `hybrid`）。
   - 使用相对路径（`base: './'`），可直接解压上传到 **itch.io**、**Cloudflare Pages**、**Vercel**、**GitHub Pages** 或任意静态服务器。
2. **`web-server`（自托管部署包）**：
   - 在 `web-static` 基础上附带可直接在服务器修改的 `config.js`（`window.STUDIO_CONFIG = { mediaBase }`）、`nginx.conf.example`、`Dockerfile`、`docker-compose.yml` 与部署说明，方便直接对接 TOS 签名服务或自有服务器。

### 5.2 桌面客户端 · Windows / macOS（第 2 段）

目标标识：**`desktop-tauri`**

- **导出产物**：一份完整、可直接构建的标准 **Tauri v2 工程包**：
  - `web/`：已构建好的正式播放器 + `bundle.json` + 随包素材（默认 `bundled` 离线模式，亦可选 `hybrid` / `remote`）。
  - `src-tauri/`：根据工程元数据自动生成的 `tauri.conf.json`（窗口标题、版本号、应用标识 `identifier`、按工程画面比例计算的初始窗口尺寸、自定义图标）、`Cargo.toml`、`src/main.rs`、`capabilities/`。
  - 桌面端 `PlatformAdapter`：存档通过 Tauri FS 写入系统应用数据目录（`AppData` / `Application Support`），支持全屏切换、退出确认；预留 Steamworks（成就 / 云存档）挂钩点。
  - 附带一键构建脚本（`build-windows.ps1` / `build-macos.sh`）与打包说明。
- **本机一键出包**：导出服务会检测本机是否已安装 Rust + Tauri CLI；若环境就绪，作者在编辑器导出页勾选「导出后立即构建安装包」，可直接在后台调用 `tauri build` 产出 `.exe` / `.msi`（或 macOS `.dmg` / `.app`）并展示构建日志。

### 5.3 小游戏平台 · 微信小游戏 / 抖音小游戏（第 3 段）

目标标识：**`wechat-game`**、**`douyin-game`**

- **为什么不能直接塞 React DOM**：原生微信/抖音小游戏运行环境无完整浏览器 DOM，主包体积上限 4MB，视频必须通过平台原生组件（`wx.createVideo` / `tt.createVideo`）并从远端 HTTPS 地址加载。
- **架构方案**：
  - **逻辑层 100% 复用**：直接打包 `@studio/kernel` + `@studio/modules` + `@studio/runtime`（纯 JS，无 DOM 依赖）和 `bundle.json`。
  - **薄平台适配层（`packages/minigame-shell`）**：
    - `MiniGameAdapter`：封装存档（`wx.getStorageSync` / `tt.getStorageSync`）、音频（`createInnerAudioContext`）、视频（`createVideo`）、画面渲染（Canvas 2D UI 层：背景图、角色立绘、对白框、选项按钮、限时进度条、章节/分支菜单）、生命周期（`onShow` / `onHide` 自动暂停音视频与倒计时）。
  - **导出产物**：标准开发者工具工程目录：
    - 微信：`game.js`、`game.json`（含 `deviceOrientation` 按工程横竖屏自动设置）、`project.config.json`（填入 AppID）、`bundle.json`、`runtime.js`、导出说明。
    - 抖音：`game.js`、`game.json`、`project.config.json`、`bundle.json`、`runtime.js`、导出说明。
  - **素材强制校验**：小游戏目标默认锁定 `remote` 模式（或小图 ≤ 2MB 分包 + 视频 `remote`），并在导出前校验是否填写了合法的 HTTPS `remoteBase` 与主包体积是否超限（4MB 预警）。

---

## 6. 编辑器界面与 CLI 入口

1. **编辑器「导出」页（`apps/editor/src/pages/ExportPage.tsx`）**：
   - 在工程顶部导航新增「导出」标签。
   - 左侧选择目标平台卡片（Web 静态包 / Web 自托管 / 桌面客户端 Tauri / 微信小游戏 / 抖音小游戏）。
   - 右侧配置表单（使用中文引导项，面向非技术人员）：
     - 基础信息：导出版本号、游戏显示名、横竖屏/窗口比例预览
     - 素材模式：`全量随包` / `在线地址` / `混合`，以及 `remoteBase` 输入框
     - 平台专属项：如桌面端 AppID / 立即构建开关，小游戏 AppID
     - 导出前检查摘要（实时复用工程校验结果 + 占位素材数量统计 + 预计包体大小）
   - 点击「开始导出」→ 调用本机服务 `POST /api/projects/:dir/export` → 展示进度、结果路径、一键下载 `.zip` 按钮与最近导出历史记录。
2. **命令行入口**：
   - `pnpm project:export <工程目录> --target <web-static|web-server|desktop-tauri|wechat-game|douyin-game> [--media bundled|remote|hybrid] [--remote-base <url>] [--out <目录>] [--zip]`
   - 方便后续 CI/CD 自动化发包。

---

## 7. 面向后期 MySQL + TOS + .NET 8 服务端的解耦设计（决策 #50）

结合 [PRODUCTION_AND_STORAGE_PLAN.md](PRODUCTION_AND_STORAGE_PLAN.md)，后期工作台数据将全部迁入 **MySQL 8.0+ + 火山引擎 TOS**，且服务端将切换为 **.NET 8（ASP.NET Core）**。为避免在 C# 中重复实现 `@studio/kernel` 与 `@studio/modules` 的解析、表达式和图校验逻辑，导出链路明确拆分为两段：

1. **编译与校验段（TypeScript 单一事实源，`@studio/runtime`）**：
   - 在浏览器编辑器（或 CI 中的 Node CLI）内，直接基于工程文档与素材清单编译出平台无关的 `ExportBundle`（`bundle.json`，内置纯 TS SHA-256 `contentHash`）。
   - 导出前体检（错误数、警告数、占位素材数、预计体积）完全在前端实时计算，不耦合底层是本地 YAML 文件还是 MySQL。
2. **打包、落库与分发段（服务端：当前 Node 本机服务 / 后期 .NET 8）**：
   - 服务端只负责**存储、素材搬运与模板组装**，完全不需要懂剧情图语义：
     - 接收前端提交的 `POST /api/projects/{slug}/exports`（含 `target`、`mediaMode`、`remoteBase`、`title`、`version` 与预编译的 `bundle` JSON）；
     - 将发布记录与 `bundle_json` 写入 MySQL `project_exports` 表；
     - 从静态模板目录读取预构建好的播放器壳（`apps/player/dist` 或桌面/小游戏壳模板），写入 `bundle.json`、`config.js`；
     - 遍历 `bundle.media.entries` 中 `delivery === "bundled"` 的条目，从 `project_media` 查出对应 `tos_key` 并从 TOS 流式写入 `ZipArchive`（.NET 8 原生 `System.IO.Compression.ZipArchive`）；
     - 将生成的 `.zip` 上传至 TOS（`exports/{slug}/{export_id}.zip`），回写 `artifact_tos_key` 与 `artifact_size`，提供预签名下载链接。

### 7.1 新增 MySQL 表结构：`project_exports`

衔接 `PRODUCTION_AND_STORAGE_PLAN.md` 编排域 5 张表，新增第 6 张发布记录表：

- `id` BIGINT PK AUTO_INCREMENT
- `project_id` BIGINT NOT NULL（关联 `projects.id`）
- `target` VARCHAR(32) NOT NULL（`web-static` / `web-server` / `desktop-tauri` / `wechat-game` / `douyin-game`）
- `title` VARCHAR(200) NOT NULL
- `version` VARCHAR(64) NOT NULL
- `content_hash` CHAR(64) NOT NULL
- `media_mode` ENUM('bundled','remote','hybrid') NOT NULL
- `remote_base` VARCHAR(512) NULL
- `bundle_json` LONGTEXT NOT NULL（或大包转存 TOS 仅存 `bundle_tos_key`）
- `artifact_tos_bucket` VARCHAR(128) NULL
- `artifact_tos_key` VARCHAR(512) NULL
- `artifact_size` BIGINT NOT NULL DEFAULT 0
- `status` ENUM('queued','building','done','failed') NOT NULL DEFAULT 'done'
- `error_msg` TEXT NULL
- `created_at` DATETIME(3) NOT NULL
- `INDEX idx_exports_project_time (project_id, created_at DESC)`

### 7.2 与 .NET 8 对齐的 HTTP 接口契约

| 接口 | 方法 | 说明 |
|---|---|---|
| `/api/projects/{slug}/exports` | `GET` | 返回历史发布记录列表 `history[]`（含 `name`、`size`、`builtAt`、`downloadUrl`） |
| `/api/projects/{slug}/exports` | `POST` | 接收 `{ target, mediaMode, remoteBase, title, version, forbidPlaceholders, bundle }`，组装 ZIP 并落库/上传 TOS，返回 `ExportResult` |
| `/api/projects/{slug}/exports/file?name=...` | `GET` | 下载发布包（本机版流式返回磁盘 zip；.NET 8 + TOS 版返回 302 预签名下载跳转） |

---

## 8. 分阶段实施计划

| 阶段 | 范围 | 验收标准 |
|---|---|---|
| **第 1 段：导出底座 + 正式播放器 + Web 发布** | `packages/runtime`（自动存档、跨周目档案、内容哈希与旧存档兼容）、`apps/player`（独立正式播放器 + `PlatformAdapter`）、`packages/exporter`（`bundle.json` 编译、素材策略、`web-static` / `web-server`）、本机服务导出接口 + 编辑器「导出」页 + CLI | 在编辑器点一下导出 Web 静态包，解压后用任意静态服务器打开即可完整游玩、自动存档、跨版本兼容，且支持 `bundled`/`remote`/`hybrid` 三种素材模式；`pnpm verify` 全通过 |
| **第 2 段：桌面客户端（Tauri）** | `desktop-tauri` 目标适配器、桌面 `PlatformAdapter`（本地目录存档/窗口比例/全屏）、标准 Tauri v2 工程模板、本机 Rust/Tauri 环境检测与一键构建 | 导出的 Tauri 工程可直接 `tauri dev` / `tauri build`；离线断网可完整游玩；有环境时可在编辑器内一键出 `.exe` |
| **第 3 段：微信 / 抖音小游戏** | `packages/minigame-shell`（无 DOM Canvas 渲染 + 音视频/存档适配）、`wechat-game` 与 `douyin-game` 目标适配器、主包体积与 HTTPS 校验 | 导出的工程包直接导入微信/抖音开发者工具即可正常运行剧情、选项、存档与远端视频播放 |
