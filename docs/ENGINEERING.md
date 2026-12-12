# 工程规范

## 依赖边界（ESLint 强制）

| 包 | 可以依赖 | 禁止 |
|---|---|---|
| `kernel` | zod | 其他内部包、Node / 浏览器 API、读时间、`Math.random` |
| `modules` | `kernel`、zod | 同上（内部包只能依赖内核） |
| `sim` | `kernel` | 同上 |
| `project` | `kernel`、`modules`、`sim`、`yaml`、Node API | React、浏览器 API |
| `importer-word-one` | `project`、`kernel`、`yaml`、zod | 引用 `../word_one` 的代码 |
| `apps/server` | `project`、`kernel`、Node API、Vite（提供页面） | 读写工作区以外的文件 |
| `ui` | React、base-ui、Tailwind、lucide | 任何内部包 |
| `apps/editor` | `kernel`、`modules`、`ui`、`project/build`、`project/files`、`server/contract`（仅类型）、React | Node API、`@studio/project` 与 `@studio/server` 的入口 |

内核不认识任何玩法：出现"好感""女朋友""天"之类的概念时，应该放进模块。

各包以 TypeScript 源码导出，没有构建步骤；只用可擦除语法（不用 `enum`、`namespace`、参数属性），相对导入写 `.ts` 扩展名。

## 写一个模块

实现 `ModuleDef`（`packages/kernel/src/module.ts`），放进 `packages/modules/src/`，并登记到 `standardModules`：

1. 结构：`config`、`character`、`flow`、`nodes`、`effects` 的 zod schema。
2. 行为（`setup` 返回）：状态、变量、条件变量与角色字段、节点与效果的解释器、规则（`invariants`）、校验（`validate`）、模拟策略（`sim`）。
   - 节点会进入别的剧情图时实现 `flows`；不等玩家也不看条件、去向固定时实现 `auto`（用于静态发现死循环）。
   - 模块会自行启动剧情图（如事件触发、结局场景）时在 `roots` 里列出，否则校验会报"永远走不到"。
3. 新的命令、动作、等待类型用 `declare module '@studio/kernel'` 追加到 `CommandMap` / `ActionMap` / `PendingMap`。
4. 状态只放 JSON 值。随机只用 `run.state.rng`。
5. 模块之间只通过 `service` 接口协作，运行前依赖写进 `requires`。
6. 需要引擎强制的规则：状态放在模块自己的状态里（不要做成剧情可写的变量），并在 `invariants` 里检查。
7. 编辑器界面：在 `ModuleDef.editor` 里给模块的节点和效果写声明（`packages/kernel/src/editor.ts`）：名称、分组、说明、字段与控件种类（文本、数字、角色、剧情图、素材、条件、效果列表、连线、列表……）、出口、新建时的默认值、卡片摘要。编辑器按声明生成卡片库、卡片和属性面板，模块不写界面代码。内置节点的写法见 `builtin-editor.ts`。
8. 模块数据的界面：模块有 `config`、`character`、`flow` 结构时，在 `editor` 里同时给出对应的 `DataEditor`（标题、说明、控件、默认值；剧情图数据可加 `expected` 提示哪些图通常需要它），并写 `label`、`description`（设置页显示）。除上面的控件外还有 `boolean`、`tags`、`object`、`record`（键 → 值，可固定键，如每个数值一行）、`items`（任意项列表）、`variant`（几种写法选一种）。模块的声明集中在 `packages/modules/src/data-editors.ts`。`tests/editor-decl.test.ts` 会检查默认值能通过结构校验。
9. 试玩里的显示：模块有自己的命令或等待类型时，在 `editor.play` 里声明（`PlayEditor`）：`commands` 把命令写成一行文字（返回 `null` 不显示），`pendings` 把等待变成提示语和若干操作按钮（每个按钮带要发给内核的 `Action`）。没有声明的命令按原样显示，没有声明的等待无法在试玩里推进。

## 编辑器

- 编辑的是**原始文档**（路径 → 内容），不是内核解析后的结果，写到一半的内容也能保存。改动经 `ProjectStore`（`apps/editor/src/model/store.ts`）进撤销记录，按文档防抖自动保存；保存时带上读取时的修订号，文件在编辑器外被改过时服务返回冲突，由用户选择用哪个版本。
- 本机服务按文档读写：`PUT /api/projects/:dir/docs?path=`（带 `base` 修订号）、`DELETE` 同路径、`POST /api/projects/:dir/trash`（把内容另存进回收站）。删除都移进工程的 `.trash/`。
- 素材文件：`GET /api/projects/:dir/media` 列出 `media/` 下的文件；`PUT …/media?path=media/<文件>` 上传（请求体为文件内容，同名时冲突，`force=1` 覆盖并把旧文件移进 `.trash/`）；`GET …/media/file?path=` 读取（带类型，支持 Range）；`DELETE …/media?path=` 移进 `.trash/`。只收格式白名单里的扩展名，不转码。素材清单（`assets.yaml`）仍按文档保存，可撤销；文件操作不进撤销记录。
- 检查在 Web Worker 里跑（`model/check.ts`），编辑器直接把原始文档交给内核（`toRawProject`），问题只带文件、不带行号。检查面板按 `issueArea`（`model/issues.ts`）把问题归到剧情图、角色、设置或素材，并给出跳转的页面。
- 试玩（`model/play.ts`）只记种子和玩家的操作；内核是确定性的，"回到上一个选择"就是去掉最后一个选择后从头重放。改变量也记成一步。试玩不写存档、不改工程文件；内容在试玩中被改过时提示用最新内容重放。
- 素材需求清单（`model/assets.ts`）：占位的素材导出 CSV（带 BOM，Excel 可直接打开）和 JSON（`format: 1`）；按编号导回时文件名去掉扩展名、不分大小写等于素材编号就算对上，放回原位置（扩展名不同则换扩展名），占位改为初稿。
- 画布与表单的数据操作放在 `apps/editor/src/model/`（纯函数，有测试），界面组件只负责显示和调用。
- 界面组件用 `packages/ui`：从 web_v4（`packages/ui/src`）复制来的 shadcn/ui 组件（base-ui + Tailwind v4）和主题（`styles/globals.css`，紫色主调），外加按同一风格补的 `textarea`、`checkbox`。复制后跑过 prettier，引用改成相对路径。要同步 web_v4 时整文件替换，再按 `globals.css` 开头的说明改回本仓库路径。web_v4 没有的组件按 shadcn 的 base-ui 写法补，不另引别的组件库。
- 编辑器自己的组合（表单项、下拉选择、确认框、深浅色切换）在 `apps/editor/src/ui/`；`styles.css` 只放画布、节点卡片、卡片库、剧本行这几处，颜色一律用主题变量。

## 测试

- `pnpm verify` 提交前必须通过。
- `tests/framework.test.ts`：框架自身行为。
- `tests/flows.test.ts`：跳转与调用、跨图检查、配音音效、从指定图试玩。
- `tests/templates.test.ts`：每个模板零错误零警告、能走到全部结局。新增模板自动纳入。
- `tests/server.test.ts`：本机服务的工程操作、按文档保存与冲突、来源与路径限制。改接口后必须通过。
- `tests/editor-decl.test.ts`：内置节点与模块的编辑器声明（出口、默认值能通过校验、摘要）。
- `tests/editor-model.test.ts`：编辑器的数据操作（改路径、撤销与合并、自动保存与冲突、节点增删改名、粘贴、自动排版、剧本拆说话人）。
- `tests/editor-play.test.ts`：试玩（两个模板走到结局、重放一致、回到上一个选择、改变量、从指定图开始）、检查问题分组、素材需求清单与按编号导回。
- 页面组件没有自动化测试，改完用 `pnpm editor` 在浏览器里实际操作一遍。
- `tests/consistency/`：与 word_one 旧引擎逐步比较。改内核或这 6 个模块后必须通过。基准提交写在 `baseline.ts` 的 `BASELINE_COMMIT`；word_one 的引擎有新提交时，先把变化搬过来，再更新基准。
- 《青梧公寓》导入出的工程（`.work/`）和基准副本（`.baseline/`）不进 git。
