/**
 * 章节地图：每张剧情图（节）一个方块，跳转与调用画成连线（自动生成，只读）。点方块在右侧预览，可从那里打开画布。
 * 分了章的工程按章的顺序从左往右每章画一个框，框里是这一章的节；点章名打开章画布。
 * 启用事件池的工程按天分列，看过后、开关、活动后续画成虚线（见 event-graph.tsx）。
 */
import { useMemo, useState } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { chapterGraph, groupFlows, ordinal, termsOf } from '../model/chapters.ts';
import { chapterHref } from '../route.ts';
import { eventMap } from '../model/event-map.ts';
import { scheduleOf } from '../model/events.ts';
import { namesOf } from '../model/names.ts';
import { chapterMap } from '../model/overview.ts';
import { enabledIds, flowRefs, flowTexts } from '../model/project.ts';
import { useResolvedTheme } from '../ui/theme.ts';
import { CanvasPlayer } from './CanvasPlayer.tsx';
import { MapCard } from './MapCard.tsx';
import { eventGraph } from './event-graph.tsx';
import { useProject } from './context.ts';
import { FlowPreview } from './FlowPreview.tsx';
import { useMediaLookup } from './media.ts';

const COL = 300;
/** 从左往右排：出口在右边，入口在左边 */
const SIDES = { sourcePosition: Position.Right, targetPosition: Position.Left };
const ROW = 128;
/** 方块上方标名字的空间 */
const TOP = 28;
/** 章框：左右留白、顶上标题栏的高度、章与章之间的空隙 */
const PAD = 24;
const HEAD = 48;
const GAP = 80;

interface FrameData extends Record<string, unknown> {
  title: string;
  count: string;
  href?: string;
}

function FrameView({ data }: NodeProps<Node<FrameData, 'frame'>>) {
  return (
    <div className="chapter-frame">
      <div className="chapter-frame-head">
        {data.href ? (
          <a href={data.href} title="打开章画布" className="font-semibold text-foreground hover:underline">
            {data.title}
          </a>
        ) : (
          <span className="font-semibold text-muted-foreground">{data.title}</span>
        )}
        <span className="text-xs text-muted-foreground">{data.count}</span>
      </div>
    </div>
  );
}

function DayLabel({ data }: NodeProps<Node<{ label: string }, 'daylabel'>>) {
  return <div className="map-day-label">{data.label}</div>;
}

const nodeTypes = { frame: FrameView, daylabel: DayLabel };

export function ChapterMap() {
  const { values, nodeEditors, dir } = useProject();
  const theme = useResolvedTheme();
  const map = useMemo(() => chapterMap(values, nodeEditors), [values, nodeEditors]);
  const names = useMemo(() => namesOf(values), [values]);
  /** 每张剧情图的开头两句，放在方块里 */
  const openings = useMemo(
    () =>
      new Map(
        flowRefs(values).map((f) => [
          f.id,
          flowTexts(f.flow, 2).map((l) => {
            // 没登记成角色的说话人（如 narrator）按旁白显示
            const who = l.speaker ? names.character(l.speaker) : '';
            return who && who !== l.speaker ? `${who}：${l.text}` : l.text;
          }),
        ]),
      ),
    [values, names],
  );
  const opening = (id: string) => openings.get(id) ?? [];
  const media = useMediaLookup(dir, values);
  const [selected, setSelected] = useState<string | null>(null);
  const [player, setPlayer] = useState<{ flow: string; key: number } | null>(null);
  const current = selected && map.nodes.some((n) => n.id === selected) ? selected : null;
  const pool = enabledIds(values).includes('pool');
  const events = useMemo(() => {
    if (!pool) return null;
    return eventGraph(values, eventMap(values, scheduleOf(values, names)), map, dir, names.kind, opening);
  }, [pool, values, map, dir, names, openings]);

  // 分了章：每章一个框，节的位置相对于框（按章内的跳转关系排）
  const framed = useMemo(() => {
    const groups = groupFlows(values);
    if (!groups.chapters.length) return null;
    const terms = termsOf(values);
    const frames: Node[] = [];
    const place = new Map<string, { parent: string; x: number; y: number; label: string }>();
    let x = 0;
    const addFrame = (
      id: string,
      data: FrameData,
      cards: { id: string; depth: number; row: number; label: string }[],
    ) => {
      const cols = Math.max(1, ...cards.map((c) => c.depth + 1));
      const rows = Math.max(1, ...cards.map((c) => c.row + 1));
      const width = cols * COL - (COL - 240) + PAD * 2;
      const height = HEAD + TOP + rows * ROW + PAD;
      frames.push({
        id,
        type: 'frame',
        position: { x, y: 0 },
        data,
        style: { width, height },
        draggable: false,
        selectable: false,
        connectable: false,
      });
      for (const c of cards)
        place.set(c.id, { parent: id, x: PAD + c.depth * COL, y: HEAD + TOP + c.row * ROW, label: c.label });
      x += width + GAP;
    };
    for (const g of groups.chapters) {
      const graph = chapterGraph(values, nodeEditors, g.chapter.id);
      addFrame(
        `frame:${g.chapter.id}`,
        {
          title: `${ordinal(terms.chapter, g.index)} ${g.chapter.title}`,
          count: `${g.sections.length} ${terms.section}`,
          href: chapterHref(dir, g.chapter.id),
        },
        graph.cards.map((c) => ({ ...c, label: ordinal(terms.section, c.index) })),
      );
    }
    if (groups.loose.length)
      addFrame(
        'frame:',
        { title: `未分${terms.chapter}`, count: `${groups.loose.length} ${terms.section}` },
        groups.loose.map((f, i) => ({ id: f.id, depth: 0, row: i, label: '' })),
      );
    return { frames, place };
  }, [values, nodeEditors, dir]);

  const nodes: Node[] = useMemo(
    () => [
      ...(framed?.frames ?? []),
      ...map.nodes.map((n) => ({
        id: n.id,
        ...(framed?.place.get(n.id)
          ? {
              parentId: framed.place.get(n.id)?.parent,
              extent: 'parent' as const,
              position: { x: framed.place.get(n.id)?.x ?? 0, y: framed.place.get(n.id)?.y ?? 0 },
            }
          : { position: { x: n.depth * COL, y: TOP + n.row * ROW } }),
        data: {
          label: (
            <MapCard
              kind={n.kind ? names.kind(n.kind) : undefined}
              place={framed?.place.get(n.id)?.label || undefined}
              title={n.title}
              lines={opening(n.id)}
            />
          ),
        },
        className: n.id === current ? 'chapter-node chapter-node-selected' : 'chapter-node',
        ...SIDES,
        draggable: false,
        connectable: false,
      })),
      // 指向不存在的剧情图：画一个虚线方块
      ...[...new Set(map.edges.filter((e) => e.missing).map((e) => e.to))].map((id, i) => ({
        id: `missing:${id}`,
        position: { x: -COL, y: (framed ? HEAD : 0) + TOP + i * ROW },
        data: { label: `${id}（不存在）` },
        className: 'chapter-node chapter-node-missing',
        ...SIDES,
        draggable: false,
        connectable: false,
      })),
    ],
    [map, current, framed, names, openings],
  );
  const edges: Edge[] = useMemo(
    () =>
      map.edges.map((e, i) => ({
        id: `e${i}`,
        source: e.from,
        target: e.missing ? `missing:${e.to}` : e.to,
        label: e.label,
        markerEnd: { type: MarkerType.ArrowClosed },
        ...(e.missing ? { className: 'chapter-edge-missing' } : {}),
      })),
    [map],
  );

  const shownNodes = events
    ? events.nodes.map((n) => (n.id === current ? { ...n, className: `${n.className ?? ''} chapter-node-selected` } : n))
    : nodes;
  const shownEdges = events ? events.edges : edges;

  if (!map.nodes.length) return <p className="text-sm text-muted-foreground">还没有剧情图。</p>;
  return (
    <div className="flex h-[560px] overflow-hidden rounded-xl ring-1 ring-foreground/10">
      <div className="canvas min-w-0 flex-1">
        <ReactFlow
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={nodeTypes}
          colorMode={theme}
          fitView
          fitViewOptions={{ maxZoom: 1, ...(events?.focus ? { nodes: [{ id: events.focus }] } : {}) }}
          minZoom={0.15}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, n) => {
            if (map.nodes.some((m) => m.id === n.id)) setSelected(n.id);
          }}
          onPaneClick={() => setSelected(null)}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {current && (
        <FlowPreview
          flowId={current}
          edges={events?.previewEdges ?? map.edges}
          media={media}
          onSelect={setSelected}
          onPreview={() => setPlayer((p) => ({ flow: current, key: (p?.key ?? 0) + 1 }))}
          onClose={() => setSelected(null)}
        />
      )}
      {player && (
        <CanvasPlayer
          flowId={player.flow}
          startNode={undefined}
          startKey={player.key}
          onClose={() => setPlayer(null)}
        />
      )}
    </div>
  );
}
