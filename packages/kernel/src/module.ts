/**
 * 玩法模块接口。模块是代码插件：声明配置结构、状态、节点与效果、条件变量、规则、校验和模拟策略。
 * 工程只在 project.yaml 里启用模块并给出配置。
 */
import type { z } from 'zod';
import type { ModuleEditor } from './editor.ts';
import type { Run } from './run.ts';
import type { Asset, Character, Effect, Flow, GameNode, Manifest, SchemaKit } from './schema.ts';
import type { Action, GameState, NodeCursor, Pending, PendingKind, Scalar, Where } from './types.ts';
import type { Validator } from './validate.ts';

export interface Range {
  min: number;
  max: number;
}

export interface VariableDecl extends Range {
  key: string;
  initial: number;
}

/** 条件表达式里的全局变量，如 day、girlfriend */
export interface GlobalValue {
  get(run: Run): Scalar;
  /** 和字符串字面量比较时检查字面量是否可能成立，不可能则返回提示 */
  literal?(literal: string): string | null;
}

/** 条件表达式里的角色字段，如 lin.stage */
export interface CharacterField {
  get(run: Run, characterId: string): Scalar;
  literal?(literal: string): string | null;
}

/** 节点不需要玩家操作、也不看任何条件时必然走向哪里，用于静态发现死循环 */
export type AutoStep =
  | { kind: 'next'; next: string }
  | { kind: 'jump'; flow: string }
  | { kind: 'call'; flow: string; next: string };

export interface NodeBehavior {
  run(run: Run, node: GameNode, at: NodeCursor): void;
  /** 本图内的后续节点，用于校验可达性 */
  next(node: GameNode): string[];
  /** 本节点会进入的其他剧情图 */
  flows?(node: GameNode): string[];
  auto?(node: GameNode): AutoStep | null;
  check?(v: Validator, node: GameNode, flow: Flow, where: string): void;
}

export interface EffectBehavior {
  /** spec 是效果对象里唯一那个键的值 */
  apply(run: Run, spec: unknown, where: Where): void;
  check?(v: Validator, spec: unknown, kind: string, id: string, where: string): void;
}

/** 终局 / 收尾：走到结束节点后由它接管 */
export interface Closer {
  begin(run: Run, request: { locked: string | null; trigger: string | null }): void;
  /** 推进收尾演出；返回 'done' 表示周目结束 */
  step(run: Run): 'continue' | 'done';
  onFlowEnd(run: Run): void;
}

/** 回到哪里：重放到第 actionIndex 个操作之前（停在那个选择上），或回到这一章的开头 */
export type RewindTarget =
  | { kind: 'choice'; actionIndex: number; chosen: number; point: string }
  | { kind: 'chapterStart' };

export interface SimHooks {
  /** 模拟器遇到本模块的等待输入时怎么应对；focus 为专注的角色 */
  pending?: Partial<Record<PendingKind, (run: Run, pending: Pending, rand: () => number, focus: string | null) => Action>>;
  /** 专注某角色时给一个效果打分 */
  scoreEffect?(effect: Effect, characterId: string): number;
  /** 超出模拟上限（判定为卡住） */
  overLimit?(state: GameState, limits: { maxStamp: number }): boolean;
  /** 进入终局那一刻记录的统计项 */
  observeAtClose?(state: GameState): Record<string, string>;
  /** 周目结束后的结果：每个角色一个，另可有一个通用结果 */
  outcomes?(state: GameState): { characters: Record<string, string>; common: string | null };
  /** 工程里声明的全部结果 id，用于找出到不了的结局 */
  possibleOutcomes?(): string[];
  /** 周目结束后能否回到之前的选择接着玩（如回溯模块的坏结局） */
  rewind?(state: GameState): RewindTarget | null;
  /** 不计入"从未触发"统计的剧情图（如结局场景） */
  excludeFromCoverage?(flow: Flow): boolean;
}

export interface ModuleHooks {
  /** 供其他模块调用的接口 */
  service?: object;
  variables?: VariableDecl[];
  globals?: Record<string, GlobalValue>;
  fields?: Record<string, CharacterField>;
  nodes?: Record<string, NodeBehavior>;
  effects?: Record<string, EffectBehavior>;
  initState?(): unknown;
  /** 在声明范围之上进一步收紧某个变量的范围 */
  limit?(run: Run, key: string, range: Range): Range;
  /** 处理本模块的等待输入；调用前 pending 已清空 */
  pending?: Partial<Record<PendingKind, (run: Run, pending: Pending, action: Action) => void>>;
  /** 没有正在播放的剧情图时决定下一步（整个工程至多一个模块提供） */
  idle?(run: Run): void;
  /** 当前时间戳（整个工程至多一个模块提供） */
  clock?(state: GameState): number;
  /** 一次推进中时间走了太久仍不需要玩家操作时返回错误信息 */
  stalled?(run: Run, startStamp: number): string | null;
  /** 一张剧情图开始播放之前（还没记访问次数）；可以改状态、发命令 */
  flowStart?(run: Run, flow: Flow): void;
  /** 周目进入收尾时（走到结束节点，或模块判定周目结束） */
  close?(run: Run): void;
  /** 本模块启动的剧情图结束后做什么 */
  origins?: Record<string, (run: Run) => void>;
  closer?: Closer;
  /** 一个时间周期结束（如夜晚结算）时的附加处理，范围限制随后统一应用 */
  periodEnd?(run: Run): void;
  /** 规则：返回违反项 */
  invariants?(run: Run): string[];
  validate?(v: Validator): void;
  /** 本模块的配置是否让周目能够结束（如设置了天数上限） */
  canClose?(): boolean;
  /** 被本模块直接引用、因此不需要自带触发条件的剧情图 */
  references?(): string[];
  /** 本模块会自行启动的其他剧情图（如带触发条件的事件、结局场景），用于发现走不到的剧情图 */
  roots?(): string[];
  sim?: SimHooks;
}

export interface SetupContext {
  /** 解析后的模块配置 */
  config: unknown;
  manifest: Manifest;
  characters: Character[];
  flows: Flow[];
  assets: Asset[];
  /** 取得所依赖模块的接口（只能取 requires 里列出的） */
  use<T extends object>(moduleId: string): T;
  /** 取得任意已启用模块的接口；运行期按需调用，没启用时返回 undefined */
  lookup<T extends object>(moduleId: string): T | undefined;
}

export interface ModuleDef {
  id: string;
  requires?: string[];
  /** 本模块引入的效果：键名 → 参数结构 */
  effects?: Record<string, z.ZodTypeAny>;
  /** 本模块引入的节点类型：类型名 → 完整节点结构（含 type 字面量） */
  nodes?(kit: SchemaKit): Record<string, z.ZodTypeAny>;
  config?(kit: SchemaKit): z.ZodTypeAny;
  character?(kit: SchemaKit): z.ZodTypeAny;
  flow?(kit: SchemaKit): z.ZodTypeAny;
  /** 本模块挂在某类节点上的数据（节点的 ext.<模块id>）：节点类型 → 结构 */
  node?(kit: SchemaKit): Record<string, z.ZodTypeAny>;
  /** 配置里带 id 的列表（条目种类 → 配置字段名），用于让校验问题指到具体行 */
  index?: Record<string, string>;
  /** 编辑器里怎么显示和新建本模块的节点与效果（每个节点类型、效果都要有） */
  editor?: ModuleEditor;
  setup(ctx: SetupContext): ModuleHooks;
}
