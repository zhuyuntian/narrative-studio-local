/**
 * 内核的状态、命令、动作类型。
 * CommandMap / ActionMap / PendingMap 用接口声明：玩法模块通过 `declare module '@studio/kernel'` 追加自己的条目。
 */
import type { Line } from './schema.ts';

export type Scalar = boolean | number | string;
export type Empty = Record<never, never>;

/** 当前执行位置。只含 JSON 值，可直接存档 */
export interface NodeCursor {
  k: 'node';
  flowId: string;
  nodeId: string;
  stepIndex: number;
  /** 谁启动了这张剧情图；图结束时由它决定接下来做什么 */
  origin: string;
}

export type Phase = { k: 'idle' } | NodeCursor | { k: 'closing' } | { k: 'finished' };

/** 「调用」节点记下的返回位置 */
export interface ReturnFrame {
  flowId: string;
  /** 返回后进入的节点；'end' 表示调用方那张图也随之结束 */
  next: string;
  origin: string;
}

/** 调用最多嵌套这么多层 */
export const MAX_CALL_DEPTH = 32;

/** 内核自带的流程来源 */
export const ORIGIN_ENTRY = 'entry';
export const ORIGIN_CLOSING = 'closing';

/** 限时选择的默认秒数（工程设置 choiceSeconds 不填时） */
export const DEFAULT_CHOICE_SECONDS = 8;

/** 角色以外的归属（旁支、通用剧情） */
export const COMMON_OWNER = 'common';

export interface ChoiceRecord {
  /** `${flowId}/${nodeId}#${第几次经过}` */
  point: string;
  flowId: string;
  nodeId: string;
  /** 做选择时的时间戳（日历模块下为第几天） */
  stamp: number;
  /** 选了第几项（从 0 数）；限时选择超时、走了单独的超时出口时为 -1 */
  chosen: number;
  /** 限时选择超时（chosen 是超时后当作选的那一项，或 -1） */
  timedOut?: true;
  /** 当时可见的选项下标（回看时原样还原） */
  visible: number[];
  /** 该选择对应的动作序号，用于重放定位 */
  actionIndex: number;
}

export interface GameState {
  schemaVersion: 1;
  contentVersion: string;
  rng: { seed: number; cursor: number };
  run: { id: string; status: 'active' | 'closing' | 'finished' };
  /** 声明过的数值变量，键如 "player.energy"、"lin.affection" */
  vars: Record<string, number>;
  /** 开关与计数：键 '' 为全局，其余为角色 id */
  flags: Record<string, Record<string, Scalar>>;
  /** 每张剧情图走过几次、最后一次的时间戳 */
  visits: Record<string, { count: number; stamp: number }>;
  phase: Phase;
  /** 调用返回栈，后进先出；没有进行中的调用时不存在这个字段 */
  callStack?: ReturnFrame[];
  pending: Pending | null;
  choices: ChoiceRecord[];
  actionCount: number;
  /** 各模块自己的状态（纯 JSON） */
  modules: Record<string, unknown>;
}

// ---------- 等待玩家的输入 ----------
export interface PendingMap {
  advance: Empty;
  /** timer：限时选择的秒数（播放端倒计时，时间到了发 timeout） */
  choice: { point: string; flowId: string; nodeId: string; visible: number[]; timer?: number };
  finished: Empty;
}
export type PendingKind = keyof PendingMap;
export type Pending = { [K in PendingKind]: { kind: K } & PendingMap[K] }[PendingKind];
export type PendingOf<K extends PendingKind> = { kind: K } & PendingMap[K];

// ---------- UI → 内核 ----------
export interface ActionMap {
  advance: Empty;
  skip: Empty;
  choose: { index: number };
  /** 限时选择的时间到了（倒计时由播放端计） */
  timeout: Empty;
}
export type ActionType = keyof ActionMap;
export type Action = { [K in ActionType]: { t: K } & ActionMap[K] }[ActionType];
export type ActionOf<K extends ActionType> = { t: K } & ActionMap[K];

// ---------- 内核 → UI ----------
export interface LineView {
  who: string;
  /** 角色显示名；未登记的说话人原样 */
  speaker: string;
  text: string;
  face?: string;
  outfit?: string;
  portrait?: string;
  /** 配音素材 id */
  voice?: string;
}

export interface ChoiceView {
  index: number;
  text: string;
}

export interface CommandMap {
  flowBegin: { flowId: string; owner: string; kind: string };
  /** 被调用的剧情图播完，回到调用方 */
  flowResume: { flowId: string };
  playVideo: { asset: string; skippable: boolean; caption?: LineView };
  showLine: { line: LineView };
  narration: { text: string };
  showImage: { asset: string };
  setBackground: { asset: string };
  playBgm: { asset: string | null };
  playSfx: { asset: string };
  wait: { seconds: number };
  /**
   * 出现选项。video：先播一遍的视频，appearAt 秒时（不填则播完时）出现选项，之后循环 idleVideo；
   * timer：限时秒数，选项出现时开始倒计时
   */
  showChoices: {
    point: string;
    prompt?: string;
    idleVideo?: string;
    video?: string;
    appearAt?: number;
    timer?: number;
    options: ChoiceView[];
  };
  varChange: { target: string; delta: number; value: number };
  /** 通知运行时立即存档；reason 为 'choice' 时必须写入成功后才能播放后续 */
  checkpoint: { reason: string };
}
export type CommandType = keyof CommandMap;
export type Command = { [K in CommandType]: { t: K } & CommandMap[K] }[CommandType];

export interface Where {
  flowId?: string;
  nodeId?: string;
}

export interface Diagnostic extends Where {
  code: string;
  message: string;
}

export interface StepResult {
  state: GameState;
  commands: Command[];
  diagnostics: Diagnostic[];
}

export type { Line };
