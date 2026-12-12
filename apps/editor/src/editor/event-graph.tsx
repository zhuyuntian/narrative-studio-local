/**
 * 事件工程的章节地图怎么画（EDITOR_PLAN 第 10.2 节，决策 #38）：分了章时每章一个框，框里按天分列；
 * 跳转、调用是实线，看过后、开关、活动后续是虚线。位置由 model/event-map.ts 算好。
 */
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react';
import type { DocValues } from '@studio/project/files';
import { groupFlows, ordinal, termsOf } from '../model/chapters.ts';
import { layoutEvents, type EventMap } from '../model/event-map.ts';
import type { ChapterMap, MapEdge } from '../model/overview.ts';
import { chapterHref } from '../route.ts';
import { MapCard } from './MapCard.tsx';

export const COL = 300;
export const ROW = 128;
export const PAD = 24;
export const HEAD = 48;
export const GAP = 80;
/** 列标题（第几天）加上方块上方标名字的空间 */
const LABEL = 58;
const SIDES = { sourcePosition: Position.Right, targetPosition: Position.Left };
const FIXED = { draggable: false, connectable: false } as const;

export interface EventGraph {
  nodes: Node[];
  edges: Edge[];
  /** 给侧边预览的"从这里去 / 从哪里来"：跳转调用加上看过后、开关 */
  previewEdges: MapEdge[];
  /** 一打开先对准的框（第一章）；不分章时看全图 */
  focus?: string;
}

export function eventGraph(
  values: DocValues,
  events: EventMap,
  jumps: ChapterMap,
  dir: string,
  kindLabel: (id: string) => string,
  opening: (id: string) => string[],
): EventGraph {
  const groups = groupFlows(values);
  const terms = termsOf(values);
  const framed = groups.chapters.length > 0;
  const frameGroups = framed
    ? [
        ...groups.chapters.map((g) => ({ chapterId: g.chapter.id, ids: g.sections.map((s) => s.id) })),
        ...(groups.loose.length ? [{ chapterId: null, ids: groups.loose.map((f) => f.id) }] : []),
      ]
    : [{ chapterId: '', ids: events.cards.map((c) => c.id) }];
  const frames = layoutEvents(events, frameGroups);
  const sectionLabel = new Map<string, string>();
  for (const g of groups.chapters) g.sections.forEach((s, i) => sectionLabel.set(s.id, ordinal(terms.section, i)));
  const titles = new Map(events.cards.map((c) => [c.id, c]));
  const activityName = new Map(events.activities.map((a) => [a.id, a.name]));

  const nodes: Node[] = [];
  /** 剧情图 → 所在框的编号（画活动后续时找同一框里的活动） */
  const frameOf = new Map<string, number>();
  let x = 0;
  frames.forEach((f, fi) => {
    const width = f.cols * COL - (COL - 240) + PAD * 2;
    const height = HEAD + LABEL + f.rows * ROW + PAD;
    const parent = framed ? `frame:${f.chapterId ?? ''}` : undefined;
    const top = framed ? HEAD : 0;
    const left = framed ? PAD : x;
    if (parent) {
      const g = groups.chapters.find((c) => c.chapter.id === f.chapterId);
      nodes.push({
        id: parent,
        type: 'frame',
        position: { x, y: 0 },
        data: g
          ? {
              title: `${ordinal(terms.chapter, g.index)} ${g.chapter.title}`,
              count: `${g.sections.length} ${terms.section}`,
              href: chapterHref(dir, g.chapter.id),
            }
          : { title: `未分${terms.chapter}`, count: `${groups.loose.length} ${terms.section}` },
        style: { width, height },
        selectable: false,
        ...FIXED,
      });
    }
    const inFrame = (pos: { x: number; y: number }) =>
      parent ? { parentId: parent, extent: 'parent' as const, position: pos } : { position: pos };
    f.columns.forEach((label, col) =>
      nodes.push({
        id: `day:${fi}:${col}`,
        type: 'daylabel',
        ...inFrame({ x: left + col * COL, y: top }),
        data: { label },
        selectable: false,
        ...FIXED,
      }),
    );
    for (const a of f.activities)
      nodes.push({
        id: `activity:${fi}:${a.id}`,
        ...inFrame({ x: left + a.col * COL, y: top + LABEL + a.row * ROW }),
        data: {
          label: (
            <MapCard kind="日程活动" title={activityName.get(a.id) ?? a.id} lines={[]} empty="玩家选了这个日程后接着播" />
          ),
        },
        className: 'chapter-node chapter-node-activity',
        ...SIDES,
        ...FIXED,
      });
    for (const c of f.cards) {
      frameOf.set(c.id, fi);
      const card = titles.get(c.id);
      const label = sectionLabel.get(c.id);
      nodes.push({
        id: c.id,
        ...inFrame({ x: left + c.col * COL, y: top + LABEL + c.row * ROW }),
        data: {
          label: (
            <MapCard
              kind={card?.kind ? kindLabel(card.kind) : undefined}
              place={label}
              title={card?.title ?? c.id}
              lines={opening(c.id)}
            />
          ),
        },
        className: card?.fallback ? 'chapter-node chapter-node-fallback' : 'chapter-node',
        ...SIDES,
        ...FIXED,
      });
    }
    x += (framed ? width : f.cols * COL) + GAP;
  });

  const real = jumps.edges.filter((e) => !e.missing);
  const edges: Edge[] = [
    ...real.map((e, i) => ({
      id: `j${i}`,
      source: e.from,
      target: e.to,
      label: e.label,
      markerEnd: { type: MarkerType.ArrowClosed },
    })),
    ...events.relations.flatMap((r, i): Edge[] => {
      const source = r.kind === 'follow' ? `activity:${frameOf.get(r.to) ?? 0}:${r.from}` : r.from;
      if (!frameOf.has(r.to) || (r.kind !== 'follow' && !frameOf.has(r.from))) return [];
      return [
        {
          id: `r${i}`,
          source,
          target: r.to,
          label: r.label,
          className: `chapter-edge-${r.kind}`,
          markerEnd: { type: MarkerType.ArrowClosed },
        },
      ];
    }),
  ];
  const previewEdges: MapEdge[] = [
    ...jumps.edges,
    ...events.relations
      .filter((r) => r.kind !== 'follow')
      .map((r) => ({ from: r.from, to: r.to, label: r.label, missing: false })),
  ];
  const first = nodes.find((n) => n.type === 'frame');
  return { nodes, edges, previewEdges, ...(first ? { focus: first.id } : {}) };
}
