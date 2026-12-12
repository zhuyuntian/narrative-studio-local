/** 画布坐标：存放在 layout/<剧情图id>.json，缺少时自动排版 */
import { asRecord, asText } from '@studio/kernel';
import { getIn } from './paths.ts';
import { END, nodesOf, type PortsOf } from './flow-ops.ts';
import type { Raw } from './project.ts';

export interface Point {
  x: number;
  y: number;
}
export type Positions = Record<string, Point>;

export const COLUMN = 400;
const GAP = 56;
const DEFAULT_HEIGHT = 150;

export function readPositions(layout: unknown): Positions {
  const out: Positions = {};
  for (const [id, p] of Object.entries(asRecord(asRecord(layout).nodes))) {
    const { x, y } = asRecord(p);
    if (typeof x === 'number' && typeof y === 'number') out[id] = { x, y };
  }
  return out;
}

export const layoutDoc = (positions: Positions) => ({ nodes: positions });

/** 分层排版：从开头按连线逐层往右，同层从上往下；走不到的节点放在最右边 */
export function autoLayout(flow: Raw, portsOf: PortsOf, heights: Record<string, number> = {}): Positions {
  const nodes = nodesOf(flow);
  const depth = new Map<string, number>();
  const order: string[] = [];
  const visit = (root: string, level: number) => {
    const queue: [string, number][] = [[root, level]];
    depth.set(root, level);
    while (queue.length) {
      const [id, d] = queue.shift() as [string, number];
      order.push(id);
      const node = nodes[id];
      if (!node) continue;
      for (const port of portsOf(node)) {
        const target = asText(getIn(node, port.path));
        if (target !== END && nodes[target] && !depth.has(target)) {
          depth.set(target, d + 1);
          queue.push([target, d + 1]);
        }
      }
    }
  };
  const start = asText(flow.start);
  if (nodes[start]) visit(start, 0);
  const deepest = () => Math.max(-1, ...depth.values());
  for (const id of Object.keys(nodes)) if (!depth.has(id)) visit(id, deepest() + 1);

  const columnY = new Map<number, number>();
  const out: Positions = {};
  for (const id of order) {
    const d = depth.get(id) ?? 0;
    const y = columnY.get(d) ?? 0;
    out[id] = { x: d * COLUMN, y };
    columnY.set(d, y + (heights[id] ?? DEFAULT_HEIGHT) + GAP);
  }
  return out;
}

/** 每个节点的位置：有存过的用存过的；全都没有时自动排版；只缺几个时放在已有内容下方 */
export function positionsFor(flow: Raw, layout: unknown, portsOf: PortsOf): Positions {
  const saved = readPositions(layout);
  const ids = Object.keys(nodesOf(flow));
  const missing = ids.filter((id) => !saved[id]);
  if (!missing.length) return saved;
  if (missing.length === ids.length) return autoLayout(flow, portsOf);
  const bottom = Math.max(...Object.values(saved).map((p) => p.y)) + DEFAULT_HEIGHT + GAP * 2;
  const left = Math.min(...Object.values(saved).map((p) => p.x));
  const out = { ...saved };
  missing.forEach((id, i) => (out[id] = { x: left + i * COLUMN, y: bottom }));
  return out;
}
