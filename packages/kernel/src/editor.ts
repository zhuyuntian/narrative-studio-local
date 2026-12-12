/**
 * 给编辑器用的声明：节点和效果在属性面板里显示哪些字段、用什么控件、有哪些出口、新建时的默认值。
 * 只是数据和纯函数，不依赖任何界面库。内核节点在 builtin.ts 里声明，模块节点由各模块声明。
 */
import type { Step } from './schema.ts';
import type { Action } from './types.ts';

/** 编辑器能提供的工程信息（来自原始文档，可能不完整） */
export interface EditorContext {
  characters: { id: string; name: string }[];
  flows: { id: string; title?: string; kind?: string }[];
  /** 正在编辑的剧情图 */
  flowId: string;
  assets: { id: string; type: string; name?: string }[];
  /** 可修改的数值变量 */
  variables: string[];
  /** 可以锁定的结局 id */
  outcomes: string[];
  outcomeNames?: Record<string, string>;
  flagNames?: Record<string, string>;
  variableNames?: Record<string, string>;
  /** 模块 id → 原始配置 */
  configs: Record<string, unknown>;
  /** 限时选择的默认秒数（工程设置） */
  choiceSeconds?: number;
}

export interface Option {
  value: string;
  label: string;
}

export type Control =
  | {
      kind: 'text';
      multiline?: boolean;
      placeholder?: string;
      suggest?: (ctx: EditorContext) => string[];
      labels?: (ctx: EditorContext) => Record<string, string>;
    }
  | { kind: 'number'; integer?: boolean; min?: number }
  /** 开关、数字或文字（如 flag 的值） */
  | { kind: 'scalar' }
  | { kind: 'select'; options: (ctx: EditorContext) => Option[] }
  | { kind: 'character' }
  | { kind: 'flow' }
  | { kind: 'asset'; types: readonly string[] }
  | { kind: 'condition' }
  | { kind: 'effects' }
  /** 场景步骤，按剧本方式编辑 */
  | { kind: 'script' }
  /** 本图内的去向（画布上的连线） */
  | { kind: 'port' }
  | {
      kind: 'list';
      item: FieldDecl[];
      itemLabel: string;
      create: (ctx: EditorContext, index: number) => Record<string, unknown>;
      min?: number;
    }
  | { kind: 'boolean'; label?: string }
  /** 一组短文字（id 列表等），可给候选 */
  | {
      kind: 'tags';
      suggest?: (ctx: EditorContext) => string[];
      labels?: (ctx: EditorContext) => Record<string, string>;
      placeholder?: string;
    }
  /** 一个对象，按字段编辑 */
  | { kind: 'object'; fields: FieldDecl[] }
  /**
   * 键 → 值的表。fixedKeys 给出时只显示这些键（如每个数值一行），否则可以自由增删键（keys 为候选）。
   */
  | {
      kind: 'record';
      keyLabel: string;
      value: Control;
      create: (ctx: EditorContext, key: string) => unknown;
      keys?: (ctx: EditorContext) => string[];
      fixedKeys?: (ctx: EditorContext) => string[];
      labels?: (ctx: EditorContext) => Record<string, string>;
    }
  /** 列表，每项用同一个控件编辑（项不是对象时用，如几种写法之一） */
  | {
      kind: 'items';
      control: Control;
      itemLabel: string;
      create: (ctx: EditorContext, index: number) => unknown;
      min?: number;
    }
  /** 几种写法选一种（如重复规则："一次"、"每次"或带冷却的对象） */
  | { kind: 'variant'; variants: Variant[]; emptyLabel?: string };

export interface Variant {
  key: string;
  label: string;
  /** 当前值是不是这种写法 */
  match(value: unknown): boolean;
  create(ctx: EditorContext): unknown;
  /** 这种写法下怎么编辑值；没有时只显示名称（如固定字面量） */
  control?: Control;
}

export interface FieldDecl {
  key: string;
  label: string;
  control: Control;
  /** 可以不填：清空时删掉这个键 */
  optional?: boolean;
  hint?: string;
}

/** 节点的一个出口：路径指向节点里保存去向的字段 */
export interface PortDecl {
  path: (string | number)[];
  label: string;
}

export interface NodeEditor {
  label: string;
  /** 卡片库里的分组：剧情 / 逻辑 / 跨图 */
  group: 'story' | 'logic' | 'flow';
  description: string;
  fields: FieldDecl[];
  /** 出口（节点内容可能写到一半，要能容错） */
  ports(node: Record<string, unknown>): PortDecl[];
  create(ctx: EditorContext): Record<string, unknown>;
  /** 卡片上显示的摘要 */
  summary?(node: Record<string, unknown>, ctx: EditorContext): string[];
  /** 会进入的其他剧情图（卡片上可双击打开） */
  target?(node: Record<string, unknown>): string | undefined;
}

export interface EffectEditor {
  label: string;
  fields: FieldDecl[];
  /** 效果对象里唯一那个键的值 */
  create(ctx: EditorContext): unknown;
  summary?(spec: Record<string, unknown>, ctx: EditorContext): string;
}

/** 模块挂在工程、角色或剧情图上的一块数据（配置、角色 ext、剧情图 ext）怎么编辑 */
export interface DataEditor {
  /** 区块标题 */
  label: string;
  description?: string;
  control: Control;
  /** 启用模块、给角色或剧情图加上这块数据时的初始值 */
  create(ctx: EditorContext): unknown;
}

export interface FlowDataEditor extends DataEditor {
  /** 这张剧情图是否通常需要这块数据（编辑器据此提示） */
  expected?(flow: Record<string, unknown>, ctx: EditorContext): boolean;
}

/** 试玩时玩家可以做的一个选择 */
export interface PlayOption {
  label: string;
  action: Action;
  /** 补充说明（如消耗） */
  hint?: string;
}

/** 试玩时一个等待类型怎么显示：提示语和可选的操作 */
export interface PendingView {
  prompt: string;
  options: PlayOption[];
}

/** 模块的等待类型与命令在编辑器试玩里怎么显示（只是数据和纯函数） */
export interface PlayEditor {
  /** 等待类型 → 显示；pending 是内核给出的等待内容 */
  pendings?: Record<string, (pending: Record<string, unknown>, ctx: EditorContext) => PendingView>;
  /** 命令 → 试玩记录里的一行；返回 null 表示不显示 */
  commands?: Record<string, (command: Record<string, unknown>, ctx: EditorContext) => string | null>;
}

export interface ModuleEditor {
  /** 模块的名称与用途（设置页显示） */
  label?: string;
  description?: string;
  nodes?: Record<string, NodeEditor>;
  effects?: Record<string, EffectEditor>;
  /** 模块配置（modules/<id>.yaml） */
  config?: DataEditor;
  /** 角色上的数据（characters/*.yaml 的 ext.<模块id>） */
  character?: DataEditor;
  /** 剧情图上的数据（ext.<模块id>） */
  flow?: FlowDataEditor;
  /** 节点上的数据（节点的 ext.<模块id>）：节点类型 → 怎么编辑 */
  node?: Record<string, DataEditor>;
  /** 试玩时的显示 */
  play?: PlayEditor;
}

// ---------- 声明时常用的小工具 ----------

export const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const asText = (v: unknown): string =>
  typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);

/** 某个模块的原始配置（可能写到一半） */
export const configOf = (ctx: EditorContext, moduleId: string): Record<string, unknown> =>
  asRecord(ctx.configs[moduleId]);
/** 原始配置里一个对象的键 */
export const keysOf = (v: unknown): string[] => Object.keys(asRecord(v));
/** 原始配置里一个列表中的文字 */
export const textsOf = (v: unknown): string[] => asList(v).filter((x): x is string => typeof x === 'string');

/** 角色 id → 名字；找不到时原样返回 */
export const characterName = (ctx: EditorContext, id: string): string =>
  ctx.characters.find((c) => c.id === id)?.name ?? id;
export const flowName = (ctx: EditorContext, id: string): string => {
  const f = ctx.flows.find((x) => x.id === id);
  return f?.title ? `${f.title}（${id}）` : id;
};
export const assetName = (ctx: EditorContext, id: string): string =>
  ctx.assets.find((asset) => asset.id === id)?.name?.trim() || id;
/** 除当前图以外的第一张图，没有时用当前图 */
export const otherFlow = (ctx: EditorContext): string => ctx.flows.find((f) => f.id !== ctx.flowId)?.id ?? ctx.flowId;
export const firstCharacter = (ctx: EditorContext): string => ctx.characters[0]?.id ?? 'someone';

const STEP_LABEL: Record<string, string> = {
  video: '视频',
  image: '图片',
  bg: '背景',
  bgm: '音乐',
  sfx: '音效',
  wait: '停顿',
  effect: '效果',
};

/** 一步的单行摘要，用于卡片和列表 */
export function stepSummary(step: unknown, ctx: EditorContext): string {
  const s = asRecord(step) as Step & Record<string, unknown>;
  if (s.line !== undefined) {
    const line = asRecord(s.line);
    return `${characterName(ctx, asText(line.who))}：${asText(line.text)}`;
  }
  if (s.narration !== undefined) return asText(s.narration);
  const key = Object.keys(s)[0] ?? '';
  const value = s[key];
  if (key === 'bgm' && value === 'stop') return '［停止音乐］';
  if (key === 'wait') return `［停顿 ${asText(value)} 秒］`;
  if (key === 'effect') return '［效果］';
  if (key === 'video')
    return `［视频］${assetName(ctx, typeof value === 'string' ? value : asText(asRecord(value).id))}`;
  return `［${STEP_LABEL[key] ?? key}］${assetName(ctx, asText(value))}`;
}
