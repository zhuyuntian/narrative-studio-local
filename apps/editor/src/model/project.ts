/** 从原始文档里读出编辑器需要的东西。文档可能写到一半，处处容错 */
import {
  asList,
  asRecord,
  asText,
  builtinModule,
  COMMON_OWNER,
  ID_PATTERN,
  type EditorContext,
  type EffectEditor,
  type ModuleDef,
  type NodeEditor,
} from '@studio/kernel';
import { compareDocPaths, docKind, type DocValues } from '@studio/project/files';
import type { Edits } from './store.ts';
import { sortCharacters } from './character-order.ts';
import type { CharacterRole } from '@studio/kernel';

export type Raw = Record<string, unknown>;

export interface FlowRef {
  /** 所在文档 */
  path: string;
  /** 在文档列表里的位置 */
  index: number;
  id: string;
  flow: Raw;
}

export interface CheckSummary {
  variables: string[];
  outcomes: string[];
  globals: string[];
}

export const layoutPath = (flowId: string) => `layout/${flowId}.json`;
export const flowFilePath = (flowId: string) => `flows/${flowId}.yaml`;

export function flowRefs(values: DocValues): FlowRef[] {
  return Object.keys(values)
    .filter((p) => docKind(p) === 'flows')
    .sort(compareDocPaths)
    .flatMap((path) =>
      asList(values[path]).map((item, index) => {
        const flow = asRecord(item);
        return { path, index, id: asText(flow.id), flow };
      }),
    );
}

export const findFlow = (values: DocValues, id: string): FlowRef | undefined =>
  flowRefs(values).find((f) => f.id === id);

/** 把改过的剧情图写回所在文档 */
/** 剧情图开头的第一句话（旁白或台词，从开始节点找起） */
export function flowOpening(flow: Raw): string {
  const nodes = asRecord(flow.nodes);
  const order = [...new Set([asText(flow.start), ...Object.keys(nodes)].filter(Boolean))];
  for (const id of order) {
    for (const step of asList(asRecord(nodes[id]).steps)) {
      const r = asRecord(step);
      const text = (typeof r.narration === 'string' ? r.narration : asText(asRecord(r.line).text)).trim();
      if (text) return text;
    }
  }
  return '';
}

/** 剧情图里的前几句（旁白或台词），从开始节点起按节点先后；speaker 是台词的说话人标识 */
export function flowTexts(flow: Raw, max: number): { speaker?: string; text: string }[] {
  const nodes = asRecord(flow.nodes);
  const order = [...new Set([asText(flow.start), ...Object.keys(nodes)].filter(Boolean))];
  const out: { speaker?: string; text: string }[] = [];
  for (const id of order) {
    for (const step of asList(asRecord(nodes[id]).steps)) {
      if (out.length >= max) return out;
      const r = asRecord(step);
      if (typeof r.narration === 'string' && r.narration.trim()) out.push({ text: r.narration.trim() });
      const line = asRecord(r.line);
      if (asText(line.text).trim()) out.push({ speaker: asText(line.who), text: asText(line.text).trim() });
    }
  }
  return out;
}

const OPENING_CHARS = 16;

/**
 * 给人看的剧情图名字：有标题用标题；没有时用开头一句话（截短），
 * 再没有才用标识。标识是给程序的字符串，不该当名字给人看。
 */
export function flowLabel(flow: Raw, id: string): string {
  const title = asText(flow.title).trim();
  if (title) return title;
  const opening = flowOpening(flow);
  if (!opening) return id;
  return opening.length > OPENING_CHARS ? `${opening.slice(0, OPENING_CHARS)}…` : opening;
}

export const hasTitle = (flow: Raw): boolean => asText(flow.title).trim() !== '';

export function replaceFlow(values: DocValues, ref: FlowRef, flow: Raw): Edits {
  const list = [...asList(values[ref.path])];
  list[ref.index] = flow;
  return { [ref.path]: list };
}

export const manifestOf = (values: DocValues): Raw => asRecord(values['project.yaml']);

export function characters(values: DocValues): { id: string; name: string }[] {
  return sortCharacters(characterRefs(values)).flatMap((character) => {
    const { id, value } = character;
    return id ? [{ id, name: asText(value.name) || id }] : [];
  });
}

/** 内核加上工程启用、框架认识的模块（按清单顺序） */
export function enabledModules(values: DocValues, registry: readonly ModuleDef[]): ModuleDef[] {
  const ids = asList(manifestOf(values).modules).filter((m): m is string => typeof m === 'string');
  return [builtinModule, ...ids.flatMap((id) => registry.filter((d) => d.id === id))];
}

export function nodeEditors(defs: readonly ModuleDef[]): Map<string, NodeEditor> {
  return new Map(defs.flatMap((d) => Object.entries(d.editor?.nodes ?? {})));
}

export function effectEditors(defs: readonly ModuleDef[]): Map<string, EffectEditor> {
  return new Map(defs.flatMap((d) => Object.entries(d.editor?.effects ?? {})));
}

export function editorContext(values: DocValues, flowId: string, check: CheckSummary | null): EditorContext {
  const configs: Record<string, unknown> = {};
  for (const p of Object.keys(values)) {
    if (docKind(p) === 'config') configs[p.slice('modules/'.length).replace(/\.ya?ml$/i, '')] = values[p];
  }
  return {
    characters: characters(values),
    flows: flowRefs(values).map((f) => ({
      id: f.id,
      title: flowLabel(f.flow, f.id),
      ...(typeof f.flow.kind === 'string' ? { kind: f.flow.kind } : {}),
    })),
    flowId,
    assets: asList(values['assets.yaml']).flatMap((a) => {
      const r = asRecord(a);
      return typeof r.id === 'string' ? [{ id: r.id, type: asText(r.type), name: asText(r.name) }] : [];
    }),
    variables: check?.variables ?? [],
    outcomes: check?.outcomes ?? [],
    outcomeNames: Object.fromEntries(
      [
        ...characterRefs(values).flatMap((character) => asList(asRecord(character.value.ext).endings)),
        ...asList(asRecord(configs.endings).epilogues),
      ].map((ending) => {
        const e = asRecord(ending);
        return [asText(e.id), asText(e.title) || asText(e.id)];
      }),
    ),
    flagNames: Object.fromEntries(
      Object.entries(asRecord(manifestOf(values).flagNames)).map(([id, name]) => [id, asText(name)]),
    ),
    variableNames: Object.fromEntries(
      (check?.variables ?? []).map((id) => {
        const global = asText(asRecord(asRecord(manifestOf(values).variables)[id]).label);
        const parts = id.split('.');
        const stat = asText(asRecord(asRecord(asRecord(configs.stats).character)[parts[parts.length - 1] ?? '']).label);
        return [
          id,
          global ||
            (stat
              ? `${characters(values).find((character) => character.id === parts[0])?.name ?? parts[0]}的${stat}`
              : id),
        ];
      }),
    ),
    configs,
    ...(typeof asRecord(values['project.yaml']).choiceSeconds === 'number'
      ? { choiceSeconds: asRecord(values['project.yaml']).choiceSeconds as number }
      : {}),
  };
}

/** 新剧情图的 id：base1、base2……中第一个没被用的（文件名也不能撞） */
export function freeFlowId(values: DocValues, base: string): string {
  const used = new Set([...flowRefs(values).map((f) => f.id), ...Object.keys(values)]);
  for (let i = 1; ; i++) {
    const id = `${base}${i}`;
    if (!used.has(id) && !used.has(flowFilePath(id)) && !used.has(layoutPath(id))) return id;
  }
}

export interface NewFlow {
  id: string;
  title: string;
  kind: string;
  owner?: string;
}

/** 新建一张剧情图（一个文件），带一个空场景作为开头 */
export function createFlow(values: DocValues, spec: NewFlow): Edits {
  const flow = {
    id: spec.id,
    owner: spec.owner ?? COMMON_OWNER,
    kind: spec.kind,
    title: spec.title,
    start: 'n1',
    nodes: { n1: { type: 'scene', steps: [{ narration: '' }], next: 'end' } },
  };
  const edits: Edits = { [flowFilePath(spec.id)]: [flow] };
  if (!manifestOf(values).entry && !flowRefs(values).length)
    edits['project.yaml'] = { ...manifestOf(values), entry: spec.id };
  return edits;
}

/** 删除剧情图：单独一个文件时删掉文件，否则从文件里拿掉这一项；坐标一并删除 */
export function removeFlow(values: DocValues, ref: FlowRef): { edits: Edits; trashCopy: boolean } {
  const list = asList(values[ref.path]);
  const edits: Edits = { [layoutPath(ref.id)]: undefined };
  if (list.length <= 1) {
    edits[ref.path] = undefined;
    return { edits, trashCopy: false };
  }
  edits[ref.path] = list.filter((_, i) => i !== ref.index);
  return { edits, trashCopy: true };
}

/** 剧情图分类的常用写法（模块配置里出现过的也算） */
export function knownKinds(values: DocValues): string[] {
  const kinds = new Set(['chapter', 'part', 'ending']);
  for (const f of flowRefs(values)) if (typeof f.flow.kind === 'string') kinds.add(f.flow.kind);
  for (const k of Object.keys(asRecord(asRecord(values['modules/pool.yaml']).kinds))) kinds.add(k);
  return [...kinds];
}

// ---------- 角色 ----------

export interface CharacterRef {
  path: string;
  id: string;
  value: Raw;
}

export function characterRefs(values: DocValues): CharacterRef[] {
  return Object.keys(values)
    .filter((p) => docKind(p) === 'character')
    .sort(compareDocPaths)
    .map((path) => {
      const value = asRecord(values[path]);
      return { path, id: asText(value.id), value };
    });
}

export const characterFilePath = (id: string) => `characters/${id}.yaml`;

/**
 * 新角色：照着已有角色来——已有角色带了哪个模块的数据，新角色也带一份初始值；
 * 还没有角色时，每个有角色数据的模块都带上。其余的可以在角色页里再加
 */
export function createCharacter(
  values: DocValues,
  defs: readonly ModuleDef[],
  ctx: EditorContext,
  id: string,
  name: string,
  presentation: { role?: CharacterRole; sortWeight?: number } = {},
): Edits {
  const existing = characterRefs(values);
  const used = (moduleId: string) =>
    !existing.length || existing.some((c) => asRecord(c.value.ext)[moduleId] !== undefined);
  const ext: Raw = {};
  for (const d of defs) if (d.editor?.character && used(d.id)) ext[d.id] = d.editor.character.create(ctx);
  return { [characterFilePath(id)]: { id, name, ...presentation, ...(Object.keys(ext).length ? { ext } : {}) } };
}

/** 新角色 id 有什么问题；没问题时返回 null */
export function characterIdProblem(values: DocValues, id: string): string | null {
  if (!id) return '请填写标识';
  if (!ID_PATTERN.test(id)) return '只能用小写字母、数字、下划线';
  if (id === COMMON_OWNER) return `${COMMON_OWNER} 是保留字`;
  if (characterRefs(values).some((c) => c.id === id) || characterFilePath(id) in values) return '已经有这个角色';
  return null;
}

// ---------- 模块 ----------

/** 模块配置所在的文档（已有 .yml 时沿用） */
export function configPath(values: DocValues, moduleId: string): string {
  const yml = `modules/${moduleId}.yml`;
  return yml in values ? yml : `modules/${moduleId}.yaml`;
}

export const enabledIds = (values: DocValues): string[] =>
  asList(manifestOf(values).modules).filter((m): m is string => typeof m === 'string');

/** 启用模块：加进清单，写一份初始配置 */
export function enableModule(values: DocValues, def: ModuleDef, ctx: EditorContext): Edits {
  const edits: Edits = { 'project.yaml': { ...manifestOf(values), modules: [...enabledIds(values), def.id] } };
  const path = configPath(values, def.id);
  if (def.editor?.config && values[path] === undefined) edits[path] = def.editor.config.create(ctx);
  return edits;
}

/** 停用模块会连带删掉的东西 */
export function moduleFootprint(
  values: DocValues,
  moduleId: string,
): { config: boolean; characters: string[]; flows: string[] } {
  return {
    config: values[configPath(values, moduleId)] !== undefined,
    characters: characterRefs(values)
      .filter((c) => asRecord(c.value.ext)[moduleId] !== undefined)
      .map((c) => asText(c.value.name) || c.id),
    flows: flowRefs(values)
      .filter((f) => asRecord(f.flow.ext)[moduleId] !== undefined)
      .map((f) => flowLabel(f.flow, f.id)),
  };
}

const withoutExt = (item: Raw, moduleId: string): Raw => {
  const ext = { ...asRecord(item.ext) };
  delete ext[moduleId];
  const next: Raw = { ...item, ext };
  if (!Object.keys(ext).length) delete next.ext;
  return next;
};

/** 停用模块：移出清单，删掉配置文件，拿掉角色和剧情图上属于它的数据 */
export function disableModule(values: DocValues, moduleId: string): Edits {
  const edits: Edits = {
    'project.yaml': { ...manifestOf(values), modules: enabledIds(values).filter((m) => m !== moduleId) },
  };
  const path = configPath(values, moduleId);
  if (values[path] !== undefined) edits[path] = undefined;
  for (const c of characterRefs(values))
    if (asRecord(c.value.ext)[moduleId] !== undefined) edits[c.path] = withoutExt(c.value, moduleId);
  const flowDocs = new Set(
    flowRefs(values)
      .filter((f) => asRecord(f.flow.ext)[moduleId] !== undefined)
      .map((f) => f.path),
  );
  for (const path of flowDocs)
    edits[path] = asList(values[path]).map((f) =>
      asRecord(asRecord(f).ext)[moduleId] !== undefined ? withoutExt(asRecord(f), moduleId) : f,
    );
  return edits;
}
