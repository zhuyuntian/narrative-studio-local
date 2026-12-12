# 多人联机剧本杀模式与统一云端平台演进方案

> 状态：**方案已定稿（待 `.NET 8 + MySQL + TOS` 服务端与数据库改造完成后按阶段开工）**  
> 对应决策：[DECISIONS.md](DECISIONS.md) #53–#54  
> 关联文档：[PRODUCTION_AND_STORAGE_PLAN.md](PRODUCTION_AND_STORAGE_PLAN.md)、[EXPORT_PLAN.md](EXPORT_PLAN.md)、[GAME_SERVER_API.md](GAME_SERVER_API.md)

---

## 1. 产品定位与双入口演进路线

多人剧本杀不另起炉灶，而是作为 `narrative_studio` 平台内的**第二种项目类型（`murder_mystery`）**，与现有单人互动叙事/互动影游项目（`interactive_story`）共享底座，但在运行与分发机制上严格区分：

| 对比维度 | `interactive_story`（单人互动剧） | `murder_mystery`（多人联机剧本杀） |
|---|---|---|
| **运行形态** | 单人游玩：可导出独立多平台包，也可在云端门户直接在线玩 | **仅云端联机房间**：选本 → 创建房间 → 邀请入座 → 实时同步跑团 |
| **数据下发** | 整包或按章节编译下发客户端执行 | **服务端权威裁剪下发（严格防剧透）**：玩家只收到当前幕次下自身角色可见的内容 |
| **语音策略** | 预录角色配音 / BGM | **不做在线实时语音**（玩家使用微信/KOOK/Discord 或线下交流），专注状态同步、线索流转与氛围音效 |
| **创建房间能力** | 无 | 专属支持（暂仅此类项目开放创建房间） |

### 双入口平台演进（全云端 Web，免安装）

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        统一云端底座（.NET 8 + MySQL + TOS）                   │
│   项目与资产库  │  统一发布版本库（Snapshot）  │  SignalR 实时房间服务  │  游戏服API │
└───────────────┬──────────────────────────────────────────┬─────────────────┘
                │                                          │
                ▼                                          ▼
  [阶段一：创作与管理后台 Studio]              [阶段二：统一客户/玩家门户 Portal]
  - 创作者/管理员登录                          - C 端玩家免安装网页直达（PC 优先 + 移动端自适应）
  - 创作/录入两类项目：                        - 在线直接云玩单人互动剧（复用 @studio/player）
    1) 单人互动剧（编排/试玩/导出/上架）        - 挑剧本杀剧本 → 创建房间 / 输入房间号加入联机
    2) 多人剧本杀（手动编辑/AI导入/校验/发布）  - 后期可扩展接入更多云端互动玩法类型
  - 后台测试开房与剧本管理
```

- **终端适配原则**：全云端 Web 免安装；**推荐 PC 端获得最佳沉浸与宽屏体验，同时所有玩家端页面完整做移动端自适应**（方便手机/平板在线下桌游或连麦时像捧着电子本一样使用）；DM 控制台以 PC/平板宽屏布局为主。

---

## 2. 剧本杀数据模型（Schema 设计）

为保持既有核心（`@studio/kernel`）的纯净与简洁，剧本杀使用独立的纯 TypeScript 领域包（建议 `packages/mm-core` / `@studio/mm-core`），只包含类型定义、静态校验器、AI 导入解析器与纯函数投影/规则工具，不耦合任何数据库或浏览器 API。

### 2.1 剧本主文档（`mm_script`）

- **基础元信息**：`id`、`name`、`subtitle`、`coverAsset`、`tags`（推理/情感/阵营/还原等）、`synopsis`（大厅公开简介）、`minPlayers` / `maxPlayers`、`estimatedMinutes`、`difficulty`。
- **主持模式标记**：`dmMode: 'dm-only' | 'auto-only' | 'both'`（决定开房时允许选择真人 DM、无 DM 自动主持，或二者皆可）。
- **房间默认开关**：`defaultRoomOptions`（如 `enablePublicChat: boolean`、`enablePrivateChat: boolean`、`enableSharedTimeline: boolean`、`allowRoleSubstitution: boolean`）。
- **可见性**：`visibility: 'private' | 'unlisted' | 'public'`（支持工作室私有/密码本与大厅公开本）。

### 2.2 角色与分幕剧本（方案 A：正文 + 结构化时间线并列）

- **`RoleSpec`（角色定义）**：
  - `id`、`name`、`genderTag`、`publicBio`（选角页公开简介）、`avatarAsset`、`portraitAsset`
  - `allowDmBot`（人数不足时是否允许 DM 托管）
  - `secretGoal`（个人秘密与胜利/任务目标）、`initialClueIds`（开局自动持有的私密线索）
- **`RoleActScript`（分幕长文本剧本）**：
  - 按 `(roleId, actId)` 存储 Markdown 长文本，保留完整叙事与心理描写，支持嵌入图片/音频资源引用，对录入现成剧本零阻力。
- **`TimelineEntry`（角色视角时间线）**：
  - `id`、`roleId`、`unlockActId`（**分幕解锁回忆**：如第 1 幕空白，进入第 2 幕后自动补全）
  - `dayGroup`（多天跨度分组，如 `案发前夜` / `案发当晚`）
  - `displayTime`（**角色主观以为的时间**，如 `19:20`，支持“手表慢了 10 分钟”等时间诡计）
  - `realOrder`（**仅 DM 端与复盘阶段可见的真实时间排序权重**，防止系统自动排序剧透时间诡计）
  - `locationId`（可选地点 ID，供创作端矩阵检查同一时刻同地点人物碰面是否穿帮）
  - `summary`（时间线卡片标题）、`detail`（展开说明）、`secretHint`（作者标注：`normal` / `suggest-hide` 建议隐瞒 / `critical` 关键节点）

### 2.3 场景平面图与多媒体搜证线索池

- **`SceneLocation`（搜证场景）**：
  - `id`、`name`、`description`、`floorPlanAsset`（可选场景平面图/现场图）、`hotspots: Array<{ id, label, xPct, yPct, cluePoolIds }>`。
  - **自适应渲染**：配置了平面图与热区时，玩家端渲染可点击的沉浸式场景热区地图；未传图时自动退化为地点卡片列表。
- **`ClueCard`（线索卡）**：
  - `id`、`title`、`content`（文字说明）、`mediaAssets`（支持多图、音频证据如电话录音、短视频证据）
  - `locationId`、`hotspotId`、`unlockActId`（从哪一幕起可搜）
  - `obtainMode: 'search' | 'initial' | 'dm-only' | 'trigger'`
  - `apCost`（搜证消耗行动点，默认 1）、`parentClueId`（深入线索链：搜到父线索后才解锁深入调查）、`canPublic`（是否允许玩家公开）、`canPrivateShare`（是否允许私发给他人）
  - `timelineHint`（可选时间戳标签，方便玩家把公开线索一键钉到共享时间轴白板上）

### 2.4 流程幕次、统一触发器与多题投票

- **`ActPhase`（全局幕次/阶段）**：
  - `id`、`order`、`name`、`kind: 'reading' | 'intro' | 'search' | 'discuss' | 'vote' | 'reveal' | 'custom'`
  - `durationSec`（建议倒计时，可为空）
  - `onEnter`：解锁指定幕次剧本与时间线、发放本幕搜证行动点（`grantAp`）、开放可搜场景列表、全员同步切换场景背景图与环境音/BGM（`bgAsset` / `bgmAsset`）
  - `hostScript`（主持词：真人 DM 模式下显示在 DM 提词器；无 DM 模式下自动作为系统旁白弹窗发给全员，作者只需写一份）
  - `autoAdvance`（无 DM 模式推进规则：`all-ready` / `ap-exhausted` / `all-voted` / `timeout` / `host-confirm`）
- **`TriggerRule`（轻量自动触发器）**：
  - 触发源：`on_enter_act` | `on_clue_found` | `on_phase_elapsed` | `on_vote_result`
  - 动作集合：给全员或指定角色发线索、弹出剧情事件卡片、切换氛围背景/BGM、解锁隐藏投票题、按投票结果跳转对应结局复盘。
  - 真人 DM 模式下，所有触发器既可自动生效，也可由 DM 在中控台随时手动触发或跳过。
- **`VoteBallot`（通用投票 / 秘密行动）**：
  - 支持配置多道题：`single-role`（选角色）、`single-clue`（选线索）、`multi-choice`（多选）、`text`（自由作答）
  - 支持实名/匿名展示、投票结束后自动统计票型或等待 DM 手动揭晓。
- **`DmManual`（DM 专用手册）**：
  - 分幕带队要点、常见问题答疑、完整真相复盘文档（复盘阶段可一键向全员开放）。

---

## 3. 双轨录入：人工编辑 + AI 辅助导入规范

同时满足“原创写作”与“现成剧本快速录入”两类诉求：

### 3.1 人工手动编辑（Studio 创作页签）
新建项目时选择类型「多人剧本杀」，进入专属 6 页签工作台：
1. **剧本概览与设置**：元信息、人数、`dmMode`、房间默认开关（公聊/私聊/白板）、封面与可见性。
2. **角色与分幕正文**：左侧角色列表 × 顶部幕次切页，编写公开简介、个人秘密与各幕 Markdown 长文本。
3. **全局时间轴矩阵（核心创作视图）**：横向为时间刻度（按 `dayGroup` + `realOrder` 排列）、纵向为各角色泳道；点击格子直接编辑时间线条目，自动高亮同时间同地点的角色交汇，防止写穿帮。
4. **场景与线索池**：上传场景底图并鼠标点击标热区、管理线索卡、配置深入调查链与音视频素材（直接复用平台 TOS 素材库与前置 AI 生图/音频工作台）。
5. **流程、触发器与投票**：拖拽编排幕次顺序、配置主持词/旁白、行动点、氛围音画、自动触发器与投票题。
6. **DM 手册、检查与导入**：编写真相复盘、一键运行静态校验、打开 AI 导入向导。

### 3.2 AI 导入说明与闭环工作流
不在底层写死某一家大模型，而是建立**“标准契约 + 导入说明 + 人工精修”**的双模式通道：

1. **内置《剧本杀标准导入规范》页面**：
   - 提供精简、无歧义的 **AI 友好导入 JSON/YAML Schema** 及完整范例文件。
   - 提供 **「一键复制 AI 拆本提示词（Prompt）」**：用户可把现成 Word/TXT/Markdown 剧本原稿连同 Prompt 发给任意外部 AI，按角色/幕次/时间线/线索自动输出标准结构；后期接入平台内置 LLM 后，也可直接上传原稿在后台异步解析。
2. **导入预览与差异校验**：
   - 粘贴或上传 AI 输出的结构后，系统先做 Schema 校验与**业务完整性检查**，以清晰中文列出待补项：
     - 缺幕/空角色本提醒；
     - 悬空线索（`parentClueId` 指向不存在、或永远无法获取）；
     - **无 DM 兼容性校验**：若剧本勾选支持无 DM，自动检查是否存在“只配了 `dm-only` 且没有自动触发器”的必得线索，或缺少自动推进条件的阶段；
     - 时间线交叉提醒（同一时间同一角色出现在两个不同地点）。
3. **落库并人工精修**：确认导入后直接生成项目文档，作者在时间轴矩阵与热区编辑器里补充图片/音频并微调细节即可发布。

---

## 4. 联机房间运行引擎与通信协议（面向 `.NET 8 SignalR`）

### 4.1 核心安全原则：服务端权威裁剪（零剧透）
- 房间开局时锁定所选剧本的**已发布不可变快照（`publication_id`）**，作者后续修改草稿不影响正在进行的房间。
- 客户端**永不拉取完整剧本 JSON**。每次状态变更或重连，服务端通过投影器 `ProjectRoomView(roomState, viewerRole)` 按观众身份实时裁剪：
  - **玩家视角**：仅下发 `unlockAct <= currentAct` 的本人剧本与本人时间线、本人私密线索、公共线索墙、自己可见的私聊记录、共享白板卡片、当前氛围与公开投票状态。
  - **DM 视角**：下发全员状态、完整真实时间轴、所有线索池与归属、全部私聊纸条流向、当前提词器与真相复盘。
- **媒体鉴权防盗链**：线索图/音频/视频的 TOS 预签名链接由房间服务在确认「该玩家已解锁该线索或该幕次」后按需签发短时有效 URL。

### 4.2 统一状态机（真人 DM + 无 DM 自动主持）
- **真人 DM 模式**：
  - DM 握有全盘控制权：推进/回退任意幕次、暂停/延长/缩短倒计时、随时给全员或指定单个角色发放/收回/强制公开任意线索、增减任意玩家行动点（AP）、手动触发事件与切换背景/BGM、查看实时投票详情、一键开启复盘（向全员解锁完整剧本与全员真实时间线）。
  - 全员点击“我已读完”时，仅在 DM 控制台亮就绪绿灯，由 DM 决定何时推进。
- **无 DM 自动主持模式**：
  - 按每幕 `autoAdvance` 与 `TriggerRule` 自动运转；`hostScript` 自动转为全员系统旁白弹窗。
  - 房间指定一名**无剧透房主（Host）**（默认建房人，可移交）：看不到任何剧透或 DM 手册，仅额外拥有防卡死按钮——**延长/暂停倒计时、跳过挂机玩家强行推进、踢人或替补换人**。

### 4.3 座位与账号解绑（防炸房）
- 房间内以 `RoleSeat`（角色席位）为核心载体，玩家账号 `UserId` 仅作为绑定关系：
  - 断线重连自动恢复原席位全部状态与未读提示；
  - 房主/DM 可在游戏任意时刻把某席位**换绑给新加入的替补玩家**，或把空位标记为 **DM 托管**。

### 4.4 L3 全员共享时间线白板
- **双视图无缝切换**：
  - **我的时间线**：自动按幕解锁，玩家可对每条标记「已交代 / 拟隐瞒」，也可记私密推理笔记。
  - **全员共享时间线白板（L3）**：
    - 采用**卡片归属权模型**（无复杂多人文本编辑冲突）：每个玩家可随时新增、编辑、撤回**自己名下的宣称卡片**——既支持从“我的时间线”一键复制贴出，也支持**刻意修改时间/地点/细节（撒谎）后贴出**。
    - 任何公共线索墙上的线索，均可一键钉到共享时间轴的指定时段做交叉比对。
    - DM 拥有白板管理权（高亮、置顶、折叠或清理任意卡片）。
    - **复盘模式**：DM 开启复盘后，白板一键可切换为**「全员上帝视角真实时间轴」**，把每位角色的真实轨迹与玩家当时贴的“谎言卡片”并排对照。

### 4.5 沉浸式搜证与线索流转
1. 玩家在当前开放的场景平面图热区（或地点列表）点击搜证，消耗对应 AP，服务端判定并返回线索卡（图文/音频/短视频）。
2. 新搜到的线索默认进入**个人私密背包**（系统动态流仅播报“某角色在书房搜查了一次”，不泄露线索名，或按剧本配置播报线索名）。
3. 玩家可对私密线索执行：
   - **公开到公共线索墙**（全员立即可见并触发系统动态播报）；
   - **私发给指定角色**（通过私聊递纸条，仅对方与 DM 可见）；
   - 若存在深入线索且 AP 足够，发起**深入调查**。
4. **DM 全控**：DM 可在控制台一键把任意隐藏线索发给指定角色、强行公开某条被玩家藏住的线索、或隐藏/回收误发线索。

### 4.6 无语音沟通层与氛围同步
- **系统动态流（常驻必开）**：记录切幕、搜证、公开线索、触发事件、投票开闭等关键节点。
- **角色间私聊 / 递纸条（核心内置）**：任意两名角色可发起私聊文本并附带私密线索卡；DM 端实时监控全部私聊流向（可按角色筛选）。
- **公屏打字（房间级可选开关）**：建房时或 DM 随时可开/关公屏文字聊天（支持文字与表情，方便不便开麦或线下需要发文字线索时使用）。
- **氛围同步**：切幕或事件触发时全员同步切换场景背景与环境音/BGM，玩家端右上角常驻独立静音与音量滑块，不干扰外部语音软件。

### 4.7 SignalR Hub 通信契约草案（`/hubs/mm-room`）

- **客户端 → 服务端命令（Client Commands）**：
  - `JoinRoom(roomCode, password?)` / `SelectSeat(roleId)` / `SetReady(ready)`
  - `SearchClue(locationId, hotspotId?, clueId?)` / `DeepSearch(parentClueId)`
  - `PublishClue(clueId)` / `ShareClueToRole(clueId, targetRoleId, note?)`
  - `UpsertBoardCard(card)` / `DeleteBoardCard(cardId)` / `PinClueToBoard(clueId, dayGroup, timeSlot)`
  - `SendPrivateMessage(targetRoleId, text, attachClueId?)` / `SendPublicMessage(text)`
  - `SubmitVote(ballotId, answers)`
  - **Host 命令（无 DM 防卡死）**：`HostExtendTimer(sec)` / `HostForceAdvance()` / `HostReassignSeat(roleId, newUserId)`
  - **DM 专属命令**：`DmGotoPhase(phaseId)` / `DmControlTimer(action, sec?)` / `DmGrantClue(clueId, target: 'all' | roleId)` / `DmHideClue(clueId)` / `DmGrantAp(roleId, delta)` / `DmTriggerEvent(triggerId)` / `DmSetAmbience(bgAsset?, bgmAsset?)` / `DmRevealAll()`
- **服务端 → 客户端推送（Server Events，全部经角色裁剪）**：
  - `RoomSnapshot(projectedState)`（进房/重连/切幕全量对齐）
  - `PhaseChanged(phaseInfo, unlockedContent, ambience)`
  - `ClueUpdated(visibilityScope, clueCard)`
  - `BoardCardUpserted(card)` / `BoardCardDeleted(cardId)`
  - `FeedEventAppended(event)` / `MessageReceived(channel, message)`
  - `VoteStateUpdated(ballotSummary)` / `TimerSynced(remainingSec, paused)`

---

## 5. 前端界面规划（PC 推荐 + 移动端自适应）

- **玩家运行端（PC 三栏布局 / 移动端底部 5 Tab 自适应）**：
  - **PC 宽屏**：左栏「角色本 & 我的时间线」｜中栏「主舞台：搜证热区图 / L3 共享时间线白板 / 公共线索墙 / 投票面板（顶栏切换）」｜右栏「系统动态 + 私聊纸条 +（可选）公屏打字」。
  - **移动端自适应**：顶部精简状态条（当前幕次、倒计时、AP、静音开关），底部 5 Tab 切换（`剧本` / `时间线` / `搜证线索` / `消息` / `我的`），保证单手阅读与点图搜证流畅。
- **DM 中控台（PC/平板宽屏为主）**：
  - 顶栏：流程进度条 + 推进/回退/倒计时控制 + 氛围切换 + 一键复盘；
  - 左侧：全员席位状态监控（在线状态、读本就绪、剩余 AP、托管/换人）；
  - 中央：切换查看「全员上帝视角时间轴矩阵」「全量线索池控管（一键发/公开/隐藏）」「实时投票监控」「DM 主持词与真相复盘」；
  - 右侧：系统动态 + 全房间私聊/公屏监控流 + 手动触发隐藏事件按钮组。

---

## 6. 与即将开展的 `.NET 8 + MySQL + TOS` 改造衔接清单

> **核心原则**：在即将进行的服务器与数据库改造中，**先不写剧本杀业务代码**，但用极小成本把以下 **5 处底层表结构与能力预留好**，避免未来接入剧本杀与客户门户时推倒重构。

### 6.1 改造第一阶段顺手预留（5 项低成本预留）

1. **`projects` 表增加项目类型与门户元字段**（扩展 [PRODUCTION_AND_STORAGE_PLAN.md](PRODUCTION_AND_STORAGE_PLAN.md) §2.1）：
   - `kind VARCHAR(32) NOT NULL DEFAULT 'interactive_story'`（当前取值 `'interactive_story'`，未来扩展 `'murder_mystery'` 等）
   - `visibility ENUM('private','unlisted','public') NOT NULL DEFAULT 'private'`
   - `cover_tos_key VARCHAR(512) NULL`
   - `summary_json JSON NULL`（按项目类型存放列表展示摘要，如单人剧的模块/章节数，剧本杀的人数/`dmMode`/时长）
2. **`project_docs.doc_kind` 改用灵活类型**：
   - 将原方案的 `ENUM('manifest','config','character','flows','assets','layout')` 调整为 **`VARCHAR(32) NOT NULL`**，未来剧本杀文档（`mm_script`、`mm_role`、`mm_timeline`、`mm_clues`、`mm_phases`、`mm_manual`）直接共用文档存储、乐观锁、历史快照与回收站表，无需改表结构。
3. **预留统一发布版本表 `project_publications`**（同时服务单人互动剧云端试玩/上架 与 剧本杀开房锁版本）：
   - `id`、`project_id`、`project_kind`、`version_label`、`content_hash`（SHA-256）、`snapshot_tos_key`（发布后的不可变编译包/剧本快照存 TOS）、`status ENUM('draft','published','archived')`、`published_at`。
4. **账号与权限模型区分双身份**：
   - 认证体系预留 `studio_users`（创作者/后台管理员）与未来 `portal_users`（C 端玩家/游客临时凭证）的边界，或统一 `users` 表配合清晰角色权限字段，避免后台编辑接口与玩家运行接口权限混杂。
5. **TOS 媒体预签名服务抽离鉴权委托**：
   - 媒体读取统一走 `ITosSignerService`，鉴权层按调用上下文判定（创作端校验项目编辑权；未来单人云玩校验章节权益；未来剧本杀房间校验角色解锁状态）。

### 6.2 延后至剧本杀专项阶段再建的表（联机运行表）

以下运行期表在服务器基础改造阶段**暂不创建**，待剧本杀模块开工时新增迁移脚本即可：
- `mm_rooms`（房间号、密码哈希、`publication_id`、`room_mode: 'dm'|'auto'`、当前阶段、倒计时、状态 JSON）
- `mm_room_seats`（`room_id`、`role_id`、`user_id`、是否房主/DM、剩余 AP、就绪状态、是否托管）
- `mm_room_clue_states`（`room_id`、`clue_id`、归属与可见范围：未发现/某角色私密/部分角色可见/全员公开）
- `mm_board_cards`（L3 共享时间线白板卡片：归属角色、时段、标题、正文、是否钉住线索、DM 置顶标记）
- `mm_room_messages`（公屏/私聊/系统事件流与附带线索记录）
- `mm_room_votes`（各轮投票与秘密行动提交记录）

---

## 7. 建议实施路线图

1. **阶段 0（当前优先）**：完成 `.NET 8 + MySQL + TOS` 服务端与数据库改造（落实 `PRODUCTION_AND_STORAGE_PLAN.md` Phase 1 + 本文第 6.1 节 5 项预留）。
2. **阶段 1（内核与导入规范）**：新增 `packages/mm-core`，实现剧本杀 Schema、静态校验器、《AI 标准导入说明》与解析器及全套单测。
3. **阶段 2（创作管理后台支持剧本杀）**：在 Studio 新建工程流程加入「多人剧本杀」类型，落地 6 页签编辑器（含全局时间轴泳道矩阵、场景热区编辑、AI 导入向导与发布快照）。
4. **阶段 3（联机房间运行闭环）**：在 `.NET 8` 后端接入 SignalR Hub 与联机运行表，上线房间创建/选角、玩家端（PC 三栏 + 移动端自适应，含 L3 共享白板、热区搜证、私聊/可选公屏）与 DM 宽屏中控台。
5. **阶段 4（统一云端客户门户 Portal）**：建设独立面向玩家的云端大厅，把「单人互动剧免安装云玩」与「多人剧本杀挑本开房」整合进同一入口，并保留向更多云端互动玩法扩展的能力。
