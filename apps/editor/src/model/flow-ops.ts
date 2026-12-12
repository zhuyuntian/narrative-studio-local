/** 对一张剧情图（原始数据）的纯函数操作：加节点、连线、删除、改名、粘贴 */
import { asRecord, asText, type PortDecl } from '@studio/kernel';
import { getIn, setIn, type Path } from './paths.ts';
import type { Raw } from './project.ts';

/** 没连线的出口写作 end：播完本图 */
export const END = 'end';

export type PortsOf = (node: Raw) => PortDecl[];

export const nodesOf = (flow: Raw): Record<string, Raw> =>
  Object.fromEntries(Object.entries(asRecord(flow.nodes)).map(([id, n]) => [id, asRecord(n)]));

export const portKey = (path: Path) => path.join('.');
export const portPath = (key: string): Path => key.split('.').map((s) => (/^\d+$/.test(s) ? Number(s) : s));

const NODE_ID = /^[A-Za-z0-9_\-一-鿿]+$/;
/** 节点名：不能是 end，不能和已有的重复 */
export function nodeIdProblem(flow: Raw, id: string, self?: string): string | null {
  if (!id) return '节点名不能为空';
  if (id === END) return '"end" 是保留字';
  if (!NODE_ID.test(id)) return '节点名只能用字母、数字、汉字、下划线和减号';
  if (id !== self && id in asRecord(flow.nodes)) return `已经有节点叫 ${id}`;
  return null;
}

export function freeNodeId(flow: Raw, base: string): string {
  const used = asRecord(flow.nodes);
  for (let i = 1; ; i++) {
    const id = `${base}${i}`;
    if (!(id in used)) return id;
  }
}

export function addNode(flow: Raw, node: Raw, id: string): Raw {
  const nodes = asRecord(flow.nodes);
  const next = { ...flow, nodes: { ...nodes, [id]: node } };
  return typeof flow.start === 'string' && flow.start in nodes ? next : { ...next, start: id };
}

export function updateNode(flow: Raw, id: string, node: Raw): Raw {
  return { ...flow, nodes: { ...asRecord(flow.nodes), [id]: node } };
}

export function setPort(flow: Raw, nodeId: string, path: Path, target: string): Raw {
  return setIn(flow, ['nodes', nodeId, ...path], target) as Raw;
}

/** 把节点所有出口按 map 改写 */
function remap(node: Raw, portsOf: PortsOf, map: (target: string) => string): Raw {
  let out = node;
  for (const port of portsOf(node)) {
    const target = asText(getIn(node, port.path));
    const changed = map(target);
    if (changed !== target) out = setIn(out, port.path, changed) as Raw;
  }
  return out;
}

/** 删除节点：指向它们的出口改为"播完本图"；删掉的是开头时，开头改为剩下的第一个节点 */
export function deleteNodes(flow: Raw, ids: readonly string[], portsOf: PortsOf): Raw {
  const gone = new Set(ids);
  const nodes: Record<string, Raw> = {};
  for (const [id, node] of Object.entries(nodesOf(flow))) {
    if (!gone.has(id)) nodes[id] = remap(node, portsOf, (t) => (gone.has(t) ? END : t));
  }
  const start = asText(flow.start);
  const first = Object.keys(nodes)[0];
  return { ...flow, nodes, ...(gone.has(start) && first ? { start: first } : {}) };
}

export function renameNode(flow: Raw, from: string, to: string, portsOf: PortsOf): Raw {
  const nodes: Record<string, Raw> = {};
  for (const [id, node] of Object.entries(nodesOf(flow))) {
    nodes[id === from ? to : id] = remap(node, portsOf, (t) => (t === from ? to : t));
  }
  return { ...flow, nodes, ...(flow.start === from ? { start: to } : {}) };
}

export interface Clip {
  nodes: Record<string, Raw>;
  positions: Record<string, { x: number; y: number }>;
}

/**
 * 粘贴：节点改用新名字；复制的节点之间的连线保留，指向这张图里已有节点的也保留，其余改为"播完本图"
 */
export function pasteNodes(flow: Raw, clip: Clip, portsOf: PortsOf): { flow: Raw; idMap: Record<string, string> } {
  let out = flow;
  const idMap: Record<string, string> = {};
  for (const id of Object.keys(clip.nodes)) {
    const fresh = id in asRecord(out.nodes) ? freeNodeId(out, 'n') : id;
    idMap[id] = fresh;
    out = addNode(out, {}, fresh);
  }
  const existing = asRecord(flow.nodes);
  for (const [id, node] of Object.entries(clip.nodes)) {
    const fixed = remap(node, portsOf, (t) => idMap[t] ?? (t in existing ? t : END));
    out = updateNode(out, idMap[id] ?? id, fixed);
  }
  return { flow: out, idMap };
}

/**
 * 节点按播放先后排：从开头节点出发沿出口逐层走，走不到的节点按原顺序排在后面。
 * 给侧边的节点树用，和画布从左往右的大致顺序一致。
 */
export function nodeOrder(flow: Raw, portsOf: PortsOf): string[] {
  const nodes = nodesOf(flow);
  const seen = new Set<string>();
  const queue = typeof flow.start === 'string' && flow.start in nodes ? [flow.start] : [];
  for (const id of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    for (const port of portsOf(nodes[id] ?? {})) {
      const target = asText(getIn(nodes[id] ?? {}, port.path));
      if (target && target !== END && target in nodes && !seen.has(target)) queue.push(target);
    }
  }
  return [...seen, ...Object.keys(nodes).filter((id) => !seen.has(id))];
}
