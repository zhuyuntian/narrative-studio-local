# 存储升级与前置生产工作台技术方案

> 状态：**方案已定稿（待开工）**，对应 [DECISIONS.md](DECISIONS.md) #31–#35。  
> 目标：将 `narrative_studio` 升级为 **MySQL（独立库）+ TOS（对象存储）** 架构，并在工作台内复刻并增强剧本库前置流程，打通 **「剧本 → 提取资产 → 生成图片 → 生成视频 → 生成/上传音频 → 互动编排工作台」** 全链路。

---

## 1. 总体架构与边界原则

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                        narrative_studio 统一工作台                             │
│                                                                              │
│  [前置生产域]                                     [互动编排域（现有）]          │
│  剧本分集 ─▶ 资产提取 ─▶ 图片生成 ─▶ 视频生成 ─▶ 音频  ═══(采用: asset_id + tos_key)═══▶  剧情图/角色/素材/设置/检查/试玩 │
│                                                                              │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
                ▼                                          ▼
     MySQL 独立库：narrative_studio              火山引擎 TOS（私有桶）
     - 编排域 5 张表（文档 JSON + 素材映射）      - 存放全部图片 / 视频 / 音频原件
     - 生产域 4 张表（剧本/资产/多版本/任务）      - 不可变 Key；预览 302 预签名直连
```

**三条核心边界：**
1. **内核纯净**：`packages/kernel`、`packages/modules`、`packages/sim` 不引入数据库、TOS、AI 任务或抽卡概念，继续保持纯数据与确定性。
2. **文件全放 TOS，库只存 Key**：所有媒体二进制文件统一存 TOS（生成的第三方临时 URL 由 Worker 第一时间转存到自有 TOS），MySQL 仅存 `(tos_bucket, tos_key)` 与元数据。
3. **两域通过 `asset_id + tos_key` 零拷贝衔接**：生产域管提示词、参考图、任务队列与多版本抽卡（v1/v2/v3…）；点「采用」时仅把选定版本的 `tos_key` 写入编排域 `project_media` 并同步 `assets.yaml`，无需搬运文件。

---

## 2. 独立 MySQL 数据库表结构（MySQL 8.0+，默认库名 `narrative_studio`）

### 2.1 编排域（5 张表）

1. **`projects`**（工程主表）
   - `id` BIGINT PK AUTO_INCREMENT
   - `slug` VARCHAR(64) UNIQUE NOT NULL（原 `dir`，正则 `^[a-z0-9_]+$`）
   - `name` VARCHAR(200) NOT NULL
   - `modules_json` JSON NOT NULL（统计缓存，供列表页快速返回）
   - `flows_count` INT NOT NULL DEFAULT 0
   - `characters_count` INT NOT NULL DEFAULT 0
   - `errors_count` INT NOT NULL DEFAULT 0
   - `warnings_count` INT NOT NULL DEFAULT 0
   - `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `deleted_at` DATETIME(3) NULL

2. **`project_docs`**（工程文档表：替代 `project.yaml`、`modules/*.yaml`、`characters/*.yaml`、`flows/**/*.yaml`、`assets.yaml`、`layout/*.json`）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL
   - `doc_path` VARCHAR(255) NOT NULL
   - `doc_kind` ENUM('manifest','config','character','flows','assets','layout') NOT NULL
   - `content` JSON NOT NULL
   - `revision` VARCHAR(64) NOT NULL（内容摘要/版本号，对应前端 `base` 乐观锁）
   - `updated_at` DATETIME(3) NOT NULL
   - UNIQUE KEY `uk_project_doc` (`project_id`, `doc_path`)
   - *注意*：读取后须按 `packages/project/src/files.ts` 的 `compareDocPaths` 排序，确保确定性随机顺序与文件夹版一致。

3. **`project_doc_history`**（文档历史快照）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL, `doc_path` VARCHAR(255) NOT NULL, `revision` VARCHAR(64) NOT NULL
   - `content` JSON NOT NULL, `saved_at` DATETIME(3) NOT NULL
   - INDEX `idx_history_doc` (`project_id`, `doc_path`, `saved_at`)

4. **`project_trash`**（文档回收站，承接 `DELETE /docs` 与 `POST /trash`）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL, `doc_path` VARCHAR(255) NOT NULL, `content` JSON NOT NULL, `deleted_at` DATETIME(3) NOT NULL

5. **`project_media`**（编排域当前采用的素材映射）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL
   - `media_path` VARCHAR(255) NOT NULL（逻辑路径，如 `media/video/sc01.mp4`）
   - `tos_bucket` VARCHAR(128) NOT NULL
   - `tos_key` VARCHAR(512) NOT NULL
   - `size` BIGINT NOT NULL, `mime_type` VARCHAR(100) NOT NULL, `sha256` CHAR(64) NULL
   - `source_type` ENUM('upload','prod_asset','imported_tos') NOT NULL DEFAULT 'upload'
   - `source_version_id` BIGINT NULL（关联 `prod_asset_versions.id`）
   - `status` ENUM('active','trashed') NOT NULL DEFAULT 'active'
   - `active_path` VARCHAR(255) GENERATED ALWAYS AS (IF(`status`='active', `media_path`, NULL)) STORED
   - `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `trashed_at` DATETIME(3) NULL
   - UNIQUE KEY `uk_project_active_media` (`project_id`, `active_path`)

### 2.2 生产域（4 张表）

6. **`script_episodes`**（剧本分集/章节）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL, `seq` INT NOT NULL, `title` VARCHAR(200) NOT NULL
   - `content` MEDIUMTEXT NOT NULL
   - `status` ENUM('draft','extracted','locked') NOT NULL DEFAULT 'draft'
   - `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `deleted_at` DATETIME(3) NULL

7. **`prod_assets`**（提取出的生产资产与分镜清单）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL, `episode_id` BIGINT NULL
   - `asset_id` VARCHAR(128) NOT NULL（对齐编排域 `assets.yaml` 的 `id`，原剧本库 `block_title`）
   - `stage` ENUM('image','video','audio') NOT NULL（对应图片 / 视频 / 音频工作页）
   - `kind` ENUM('character_sheet','portrait','bg','image','keyframe','video','bgm','sfx','voice') NOT NULL
   - `name` VARCHAR(200) NOT NULL
   - `meta_json` JSON NOT NULL（角色、服装、场景、镜头号、时长、画幅、音色/风格标签等）
   - `prompt` TEXT NULL
   - `ref_asset_ids_json` JSON NOT NULL（依赖的上游参考资产 `prod_assets.id` 列表，如首帧依赖角色图+场景图、视频依赖首帧图）
   - `selected_version_id` BIGINT NULL（当前采用的 `prod_asset_versions.id`）
   - `sort_order` INT NOT NULL DEFAULT 0
   - `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `deleted_at` DATETIME(3) NULL
   - INDEX `idx_prod_project_stage` (`project_id`, `stage`, `sort_order`)

8. **`prod_asset_versions`**（多版本抽卡与手动上传记录）
   - `id` BIGINT PK AUTO_INCREMENT
   - `prod_asset_id` BIGINT NOT NULL, `version_num` INT NOT NULL
   - `origin` ENUM('ai','upload','imported') NOT NULL DEFAULT 'ai'
   - `status` ENUM('queued','running','done','failed') NOT NULL DEFAULT 'queued'
   - `tos_bucket` VARCHAR(128) NULL, `tos_key` VARCHAR(512) NULL, `thumb_tos_key` VARCHAR(512) NULL
   - `size` BIGINT NULL, `mime_type` VARCHAR(100) NULL, `duration_ms` INT NULL, `width` INT NULL, `height` INT NULL
   - `prompt_snapshot` TEXT NULL, `params_json` JSON NULL
   - `provider` VARCHAR(64) NULL, `model` VARCHAR(128) NULL, `error_msg` TEXT NULL
   - `created_at` DATETIME(3) NOT NULL, `finished_at` DATETIME(3) NULL
   - UNIQUE KEY `uk_asset_version` (`prod_asset_id`, `version_num`)

9. **`gen_tasks`**（异步 AI 生成任务队列）
   - `id` BIGINT PK AUTO_INCREMENT
   - `project_id` BIGINT NOT NULL
   - `task_type` ENUM('extract','image','video','audio') NOT NULL
   - `target_id` BIGINT NOT NULL（`script_episodes.id` 或 `prod_asset_versions.id`）
   - `provider` VARCHAR(64) NOT NULL, `external_task_id` VARCHAR(255) NULL
   - `payload_json` JSON NOT NULL
   - `status` ENUM('queued','submitted','running','done','failed','cancelled') NOT NULL DEFAULT 'queued'
   - `retry_count` INT NOT NULL DEFAULT 0, `error_msg` TEXT NULL
   - `created_at` DATETIME(3) NOT NULL, `started_at` DATETIME(3) NULL, `finished_at` DATETIME(3) NULL
   - INDEX `idx_tasks_poll` (`status`, `created_at`)

---

## 3. TOS 存储与读写规范

- **不可变 Key 命名**：`studio/<project_slug>/<stage>/<uuid><ext>`（例如 `studio/qingwu/video/8f3a....mp4`）。覆盖素材时生成新对象、旧记录标 `trashed`，不覆写旧 Key，避免缓存污染和误删丢失。
- **预览 / 播放**：`GET/HEAD /api/projects/:dir/media/file?path=...`（及生产域版本预览接口）查库取 `(tos_bucket, tos_key)` → 预签名 GET URL（1 小时有效，服务端缓存半程）→ 返回 **`302 Found`**，浏览器直连 TOS，原生支持视频 `Range` 拖动。
- **上传**：一期采用**服务端流式转存 TOS**（前端 `PUT` 零改动，无需配 TOS CORS）；先传 TOS 再写 MySQL，写库失败则补偿删 TOS 对象。二期可按需升级为预签名直传。
- **删除**：仅软删数据库状态（`status='trashed'`），不立即删除 TOS 对象；物理清理由独立回收站清理操作触发。
- **环境变量**：沿用 `word_one` 的 `TOS_ACCESS_KEY` / `TOS_SECRET_KEY` / `TOS_ENDPOINT` / `TOS_REGION` / `TOS_BUCKET`，新增 `STUDIO_TOS_PREFIX=studio/`、`STUDIO_STORAGE=mysql|file`、`DATABASE_URL=mysql://...`。

---

## 4. AI 供应商 Adapter 与音频平台设计

后端新增 `packages/ai-providers`（或 `apps/server/src/providers/`），统一抽成 4 个可插拔接口，业务层不耦合具体厂商：

1. **`LlmProvider`**（剧本资产提取）：**先沿用现有剧本库一致的模型与协议**，输出严格 JSON Schema（角色/服装、场景、道具、分镜及首帧/视频提示词）。
2. **`ImageProvider`**（图片资产生成）：**先沿用现有剧本库一致的生图接口**，支持文生图 + 多参考图生图（自动拼接上游已选定的角色定妆图 + 场景图预签名 URL）。
3. **`VideoProvider`**（视频资产生成）：**先沿用现有剧本库一致的生视频接口**，支持首帧/首尾帧/参考图生视频，支持异步提交 + 状态轮询。
4. **`AudioProvider`**（音频资产：BGM / 音效 / 配音）：
   - 对接新选定的音乐/音频生成平台（异步提交 + 轮询 + 转存 TOS）；
   - **原生支持手动上传**：在音频页直接上传 `.mp3/.wav/.ogg/.m4a` 生成一条 `origin='upload'` 的 `prod_asset_versions` 记录（同样走 TOS + 存 key + 支持多版本切换与一键采用到编排域）。

---

## 5. 分期实施路线（每期可独立验收）

### Phase 1 — 存储底座：MySQL 独立库 + TOS
- 把 `apps/server/src/workspace.ts` 抽象为异步 `ProjectStore` 接口，保留 `FileStore`（单测/离线用），新增 `MysqlTosStore`（`mysql2` + `@volcengine/tos-sdk`）。
- 落地编排域 5 张表建表迁移脚本（SQL migrations）。
- 实现 TOS 302 预签名预览、流式上传、软删回收站、`importFolder` 事务导入。
- 编写 CLI 迁移/导出工具：
  - 将现有 `studio_workspace/<工程>` 导入 MySQL + TOS（支持读取 `word_one/apps/media-proxy/media_map.json` 零拷贝登记已有视频 `tos_key`）；
  - 将 MySQL 工程导出为标准 YAML 文件夹（兼容现有 `project:check` / `project:sim`）。
- **验收标准**：现有编辑器全功能（画布、角色、设置、素材、检查、试玩）在 MySQL + TOS 下跑通，测试通过。

### Phase 2 — 剧本管理 & 资产提取
- 落地 `script_episodes`、`prod_assets` 表及接口。
- 编辑器新增顶部前置页：`剧本`（分集 CRUD、文本编辑）与 `资产提取`（调用 `LlmProvider` 提取角色/场景/分镜清单、人工增删改、配置参考图依赖关系）。
- 实现「一键同步骨架到编排域」：把确认后的角色和占位素材写入 `characters/*.yaml` 与 `assets.yaml`。
- **验收标准**：输入一集剧本 → 提取出完整角色/场景/分镜清单 → 人工调整后一键同步到编排域。

### Phase 3 — 图片生成工作台 & 异步 Worker
- 落地 `prod_asset_versions`、`gen_tasks` 表与后台异步轮询 Worker（负责外部调用、进度更新、成品自动转存 TOS、失败重试）。
- 接入与现有剧本库一致的 `ImageProvider`。
- 编辑器新增 `图片生成` 页：按类型分组（角色定妆/立绘、场景背景、分镜首尾帧），支持自动关联参考图、多版本抽卡对比、手动上传替代、一键「采用」同步 `tos_key` 到编排域。
- **验收标准**：生成角色图与场景图 → 以它们为参考生成分镜首帧图 → 选版采用后编排域与试玩立刻显示。

### Phase 4 — 视频生成 & 音频工作台（全链路闭环）
- 接入与现有剧本库一致的 `VideoProvider`；编辑器新增 `视频生成` 页，自动带入 Phase 3 选定的首帧图/参考图，支持多版本视频对比播放、重抽、一键「采用」同步 `tos_key` 到编排域。
- 新增 `音频` 页：支持**手动上传** BGM / 音效 / 配音（存 TOS、多版本管理、一键采用），并接入新选定的音乐生成平台 `AudioProvider`。
- **验收标准**：从剧本到可试玩互动工程全流程在 `narrative_studio` 内部闭环完成；《青梧公寓》可完整跑通编辑与试玩。

---

## 6. 下次开工前仅需补齐的对接信息

进入各阶段前提供对应接口凭据即可，不阻塞 Phase 1 启动：
- **Phase 1 启动所需**：独立 MySQL 连接串（主机/端口/账号/库名 `narrative_studio`）+ TOS 凭据与桶名（可复用 `word_one` 桶 + `studio/` 前缀）。
- **Phase 2–4 接入所需**：现有剧本库所用的 LLM / 生图 / 生视频接口文档或环境变量配置，以及新音频/音乐平台的 API 文档。
