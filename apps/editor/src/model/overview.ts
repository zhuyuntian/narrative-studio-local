/** 总览用的数据：章节地图（剧情图之间的跳转与调用）、事件列表（带触发条件的剧情图） */
import { asList, asRecord, asText, type NodeEditor } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { nodesOf } from './flow-ops.ts';
import { flowLabel, flowRefs, manifestOf } from './project.ts';

export interface MapNode {
  id: string;
  title: string;
  kind: string;
  /** 第几列（从开局算起要经过几次跳转） */
  depth: number;
  row: number;
}

export interface MapEdge {
  from: string;
  to: string;
  /** 节点类型的名称，如"跳转""调用" */
  label: string;
  /** 目标剧情图不存在 */
  missing: boolean;
}

export interface ChapterMap {
  nodes: MapNode[];
  edges: MapEdge[];
}

/** 从各剧情图里会进入别的图的节点生成连线，按从开局起的距离分列 */
export function chapterMap(values: DocValues, editors: ReadonlyMap<string, NodeEditor>): ChapterMap {
  const flows = flowRefs(values).filter((f) => f.id);
  const ids = new Set(flows.map((f) => f.id));
  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  for (const f of flows) {
    for (const node of Object.values(nodesOf(f.flow))) {
      const editor = editors.get(asText(node.type));
      const to = editor?.target?.(node);
      if (!editor || !to) continue;
      const key = `${f.id}>${to}>${editor.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: f.id, to, label: editor.label, missing: !ids.has(to) });
    }
  }

  // 先从开局出发，再从没有入边的图出发，最后剩下的（成环）各自成列
  const out = new Map<string, string[]>();
  const incoming = new Set<string>();
  for (const e of edges) {
    if (e.missing) continue;
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    if (e.from !== e.to) incoming.add(e.to);
  }
  const depth = new Map<string, number>();
  const walk = (root: string) => {
    if (depth.has(root)) return;
    depth.set(root, 0);
    const queue = [root];
    while (queue.length) {
      const id = queue.shift() as string;
      const d = depth.get(id) ?? 0;
      for (const next of out.get(id) ?? []) {
        if (depth.has(next)) continue;
        depth.set(next, d + 1);
        queue.push(next);
      }
    }
  };
  const entry = asText(manifestOf(values).entry);
  if (ids.has(entry)) walk(entry);
  for (const f of flows) if (!incoming.has(f.id)) walk(f.id);
  for (const f of flows) walk(f.id);

  const rows = new Map<number, number>();
  const nodes = flows.map((f) => {
    const d = depth.get(f.id) ?? 0;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    return { id: f.id, title: flowLabel(f.flow, f.id), kind: asText(f.flow.kind), depth: d, row };
  });
  return { nodes, edges };
}

export interface EventRow {
  id: string;
  title: string;
  kind: string;
  owner: string;
  draft: boolean;
  /** 没填触发条件 */
  noTrigger: boolean;
  slots: string[];
  from?: number;
  to?: number;
  when: string;
  repeat: string;
  weight: number;
}

const repeatText = (v: unknown): string => {
  if (v === undefined || v === 'once') return '一次';
  if (v === 'always') return '每次';
  const r = asRecord(v);
  const parts = [
    r.cooldownDays !== undefined ? `隔 ${asText(r.cooldownDays)} 天` : '',
    r.max !== undefined ? `最多 ${asText(r.max)} 次` : '',
  ].filter(Boolean);
  return parts.join('，') || '冷却';
};

const optNum = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** 事件列表：分类在事件池里登记过的剧情图，或者已经填了事件触发的剧情图 */
export function eventRows(values: DocValues): EventRow[] {
  const kinds = Object.keys(asRecord(asRecord(values['modules/pool.yaml'] ?? values['modules/pool.yml']).kinds));
  return flowRefs(values)
    .filter((f) => f.id && (kinds.includes(asText(f.flow.kind)) || asRecord(f.flow.ext).pool !== undefined))
    .map((f) => {
      const pool = asRecord(asRecord(f.flow.ext).pool);
      const trigger = asRecord(pool.trigger);
      const days = asRecord(trigger.days);
      const from = optNum(days.from);
      const to = optNum(days.to);
      return {
        id: f.id,
        title: flowLabel(f.flow, f.id),
        kind: asText(f.flow.kind),
        owner: asText(f.flow.owner),
        draft: f.flow.status === 'draft',
        noTrigger: pool.trigger === undefined,
        slots: asList(trigger.slots).map(asText),
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
        when: asText(trigger.when),
        repeat: repeatText(pool.repeat),
        weight: optNum(pool.weight) ?? 1,
      };
    });
}

export interface EventFilter {
  slot?: string;
  day?: number;
  owner?: string;
  kind?: string;
}

/** 按时段、天数、角色、分类筛选；天数看是否落在触发的天数范围里 */
export function filterEvents(rows: readonly EventRow[], f: EventFilter): EventRow[] {
  return rows.filter(
    (r) =>
      (!f.slot || r.slots.includes(f.slot)) &&
      (f.day === undefined ||
        (!r.noTrigger && (r.from === undefined || f.day >= r.from) && (r.to === undefined || f.day <= r.to))) &&
      (!f.owner || r.owner === f.owner) &&
      (!f.kind || r.kind === f.kind),
  );
}
