# 工程文件夹格式（format: 1）

工程是纯数据。结构由 `packages/kernel` 与已启用模块的 schema 定义，写错会在 `pnpm project:check` 里带文件行号报出。完整可运行的例子：运行 `pnpm import:word-one` 后看 `.work/qingwu/`。

```
project.yaml             清单
modules/<模块id>.yaml     模块配置
characters/*.yaml        每个文件一个角色
flows/**/*.yaml          每个文件一组剧情图（列表）。按文件名排序，顺序会影响随机抽取
assets.yaml              素材清单（列表）
layout/<剧情图id>.json    编辑器记的节点坐标 { "nodes": { 节点id: { "x", "y" } } }；加载器忽略它，缺了编辑器自动排版
.trash/                  编辑器删除的文件移到这里（按删除时间分文件夹），不参与加载
```

编辑器新建的剧情图一张一个文件：`flows/<剧情图id>.yaml`。手写时一个文件放多张也可以，编辑器照样能改。

## project.yaml

```yaml
format: 1
id: demo
name: 示例
version: "1"                 # 内容版本，写进存档
modules: [stats, relations]  # 启用的模块
variables:                   # 不属于角色的数值变量
  player.energy: { min: 0, max: 100, initial: 100, label: 精力 }   # label：编辑器里的显示名，可不填
entry: prologue              # 开局剧情图；有日历模块驱动时可不写
screen: { width: 1080, height: 1920 }   # 画面尺寸，决定客户端宽高比（试玩窗口照它）；不填按 1280×720 横屏
terms: { chapter: 集, section: 场 }     # 章与小节两层的叫法；不填为 章 / 节
choiceSeconds: 8                       # 限时选择的默认秒数（选项节点 timed: true 时用）；不填为 8
chapters:                              # 章列表，顺序即章的顺序；不写就不分章
  - id: ch1
    title: 接头                         # 只写名字，"第一集"由顺序自动编号
    summary: 可选，给写作者看的简介
    sections: [chapter1, memory]        # 这一章的小节（剧情图 id），顺序即小节顺序，第一个是开头小节
```

章与小节（EDITOR_PLAN 第 11 节）：一个小节就是一张剧情图，剧情图文件不加字段，归属和顺序只记在 `chapters` 里。不属于任何章的剧情图算"未分章"。检查会报：章的标识重复（错误）；`sections` 里写了不存在的剧情图、同一张剧情图写在两章里（警告）。启用 `chapters` 模块后章有先后（EDITOR_PLAN 第 11.3 节）：开局必须是第一章的开头小节；跨章只能从上一章跳到下一章的开头小节，跳过、跳回、进中间小节、调用别的章的小节都报错；选了清零时，条件里读的数值、开关、看过的剧情只在前面的章里改过会报警告。不启用时章只用于编辑器里的分组和编号，运行时不看。

## 角色

```yaml
id: lin
name: 林晚
role: protagonist             # 可不填：protagonist 主角 / supporting 配角 / extra 群演；不填为未分类
sortWeight: 100               # 可不填，默认 0；非负整数，同类里越大越靠前
profile: 可选
portraits: { default: 素材id, map: { 服装: { 表情: 素材id } } }
ext:                          # 各模块挂在角色上的数据
  stats: { initial: { affection: 10 }, traits: {} }
```

角色的分类与排序权重只影响编辑器展示：主角 → 配角 → 群演 → 未分类，同类按权重从高到低；权重相同保留原文件顺序。总览角色卡、角色管理列表及角色选择器使用相同顺序。文件加载顺序、引擎角色顺序和游戏规则保持不变。

## 剧情图

```yaml
- id: prologue
  owner: common               # 角色 id 或 common
  kind: story                 # 分类标签，含义由模块决定
  status: ready               # ready / draft
  start: n1
  nodes:
    n1: { type: scene, steps: [{ narration: 开始了。 }], next: end }
  ext:                        # 各模块挂在剧情图上的数据
    pool: { trigger: { slots: [morning] }, repeat: once, weight: 1 }
```

内核节点：`scene`、`choice`、`effect`、`branch`、`end`、`jump`、`call`。`next: end` 表示这张图播完。
所有节点（含模块节点）都可以带 `title`（标题）和 `note`（备注），不影响运行；还可以带 `ext`：各模块挂在节点上的数据（如回溯模块在结束节点上的 `ext.rewind.after`），只有模块声明过的节点类型能写。
### 限时选择

选项节点可以加（都可不填，默认不限时，EDITOR_PLAN 第 14 节）：

```yaml
ask:
  type: choice
  prompt: 你怎么回答？
  video: v_standoff        # 进入选择时先播一遍的视频
  appearAt: 3              # 在这个视频第 3 秒出现选项，视频继续播；不填则播完时出现
  idleVideo: v_wait        # 之后循环的等待画面
  timed: 5                 # 限时 5 秒；写 true 用 project.yaml 的 choiceSeconds
  timeout: { next: late }  # 超时走单独的出口；或 { option: 2 } 当作选了第 2 项（从 1 数）
  options: [...]
```

- `timeout` 可以同时写 `option` 和 `next`：那一项被条件藏起来时改走 `next`。
- 倒计时由播放端计，时间到了发"超时"操作（`{ t: timeout }`），内核按 `timeout` 走；重放、回溯、批量模拟照常。
- 存档里的选择记录：超时记 `timedOut: true`，走超时出口时 `chosen` 为 -1。
- 检查报：限时却没设超时后怎么走、当作选的项不存在、那一项有出现条件又没接超时出口（错误）；没限时却设了超时、没有视频却设了出现时间（警告）。

场景步骤：`video`、`line`、`narration`、`image`、`bg`、`bgm`、`sfx`、`wait`、`effect`。
对白可带 `voice: 素材id`（配音）。
内核效果：`add`、`set`、`flag`。
条件表达式：与 word_one `CONTENT_SPEC.md` §6 的语法相同；内核函数 `flag()`、`<角色>.flag()`、`seen()`、`chance()`。

## 跨剧情图

| 节点 | 写法 | 行为 |
|---|---|---|
| 跳转 | `{ type: jump, to: ch2 }` | 离开当前图，进入目标图开头，不返回 |
| 调用 | `{ type: call, flow: memory, next: n3 }` | 播完目标图后回到 `next`；`next: end` 表示返回后本图也结束 |

- 调用可以嵌套，最多 32 层。
- 被调用的图里再跳转，跳到的图播完后仍回到原来的调用方。
- 任何一层走到 `type: end`，整局进入结局，不再返回。
- 只能通过锁定进入的结局（如中途坏结局）要写 `when: "false"`，否则正常结算时可能被选中。

校验会报：目标不存在或是草稿（错误）；没有停顿也没有条件的循环（错误）；永远走不到的剧情图（警告）。

## 素材

`assets.yaml` 每项：`id`、`type`（`video` / `image` / `portrait` / `bg` / `bgm` / `sfx` / `voice`）、`file`，可选 `name`（可修改的素材名称）、`character`、`outfit`、`location`、`batch`、`status`（`placeholder` / `draft` / `final`）、`note`、`description`（内容描述，用于素材需求清单）。

### 唯一标识与显示名称（决策 #47）

引用使用标识，名称可修改、可重复；改名不会修改标识、表达式、素材路径或批量导回规则。名称字段都兼容旧工程，不填时显示原标识。

| 数据对象 | 标识 | 名称 |
|---|---|---|
| 工程、角色、日程活动 | `id` | `name` |
| 章、剧情图、节点、结局 | `id` 或节点键 | `title` |
| 素材 | `id` | `name`（新导入时由原文件名初始化） |
| 数值、全局变量、性格维度 | 键或 `id` | `label` |
| 时段、关系阶段 | 时段 / 阶段标识 | `calendar.slotNames` / `relations.stageNames` |
| 事件分类 | 分类标识 | `project.yaml.kindNames`，未填时使用 `pool.kinds.<id>.label` |
| 事件分组 | 分组标识 | `pool.groupNames` |
| 开关 | 开关标识 | `project.yaml.flagNames`，角色专属键如 `lin.helped` |
| 服装、表情 | 立绘表的键 | 角色 `portraits.outfitNames` / `portraits.faceNames` |

素材需求清单同时导出编号和名称。制作完成的文件仍按编号（素材 `id`）匹配，不能用可重复的显示名称匹配。

素材文件放在 `media/` 下（可以分子文件夹），`file` 写相对工程根目录的路径，如 `media/bg_dock.jpg`。认识的格式：mp4、webm、jpg、png、webp、mp3、m4a、wav、ogg。文件还没做好时 `file` 可以先写预定的路径，`status` 标 `placeholder`。

## 模块

| 模块 | 依赖 | 配置要点 | 角色 / 剧情图数据 | 提供 |
|---|---|---|---|---|
| `stats` 角色数值 | — | `character`（数值范围，可带显示名 `label`）、`traits`、`focus` | `ext.stats` | 角色变量 |
| `relations` 关系阶段 | — | `stages`、`stageNames`（阶段 → 显示名，可不填） | `ext.relations`：`initial`、`thresholds` | 字段 `stage`，效果 `stage` |
| `exclusive` 唯一恋人 | relations | `stage`、`formerStage`、`variable`、`attitudeField` | `ext.exclusive`：`caps`、`eachPeriod`、`tag` | 节点 `confess`，效果 `breakup` |
| `calendar` 日历与日程 | — | `slots`、`slotNames`（时段 → 显示名，可不填）、`endDay`、`energy`、`plan`、`nightly`、`companionWhen`、`activities` | — | `day`、`slot`，节点 `schedule` |
| `pool` 事件池调度 | calendar | `kinds`：分类 → `rank`、`group`、显示名 `label`（可不填） | `ext.pool`：`trigger`、`repeat`、`weight` | 按时段挑剧情图 |
| `endings` 多结局结算 | — | `epilogues`、`order` | 角色 `ext.endings`（列表，末项无条件）；结局场景 `ext.endings.scene` | 终局结算与演出 |
| `rewind` 回溯 | — | `jump`：剧情树何时可跳（`chapterCleared` 默认 / `anytime` / `allCleared`）；`unexplored`：没走过的分支（`lock` 默认 / `text` / `hide`） | 结束节点 `ext.rewind.after`：`last` / `end` / `choice`（`node`、可带 `flow`），不填按章自动 | 坏结局后回到选择；命令 `endReached` |
| `chapters` 章节 | — | `carry`：进入下一章时 `keep` 带过去（默认）/ `reset` 清零 | —（章列表写在 `project.yaml` 的 `chapters`） | 章的先后检查；命令 `chapterEnter`（带进章记录）、`chapterClear` |

显示名（`label`、`stageNames`、`slotNames`）只给编辑器用：事件列表、句子式条件、触发说明里显示中文名；不填就显示标识，对运行没有影响。
