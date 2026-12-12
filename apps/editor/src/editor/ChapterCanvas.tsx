/**
 * 章画布：一章的小节卡片，小节之间的跳转、调用画成连线，连到别的章的画在两侧。
 * 点卡片在右侧看这一节（改标题、调顺序、换章、预览），双击打开小节画布；没选卡片时右侧是这一章的设置与"新建小节"。
 * 卡片位置按跳转关系自动排，不能拖。
 */
import { useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MonitorPlay, Plus, Trash2 } from 'lucide-react';
import { asText } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { Textarea } from '@studio/ui/components/textarea';
import {
  chapterEdit,
  chapterGraph,
  chaptersOf,
  groupFlows,
  ordinal,
  patchChapter,
  placeSection,
  removeChapter,
  removeSection,
  sectionPlace,
  shiftChapter,
  shiftSection,
  termsOf,
  type OutsideLink,
} from '../model/chapters.ts';
import { issueTarget } from '../model/issues.ts';
import { namesOf } from '../model/names.ts';
import type { MapEdge } from '../model/overview.ts';
import { findFlow, flowLabel, flowTexts, type Raw } from '../model/project.ts';
import { chapterHref, flowHref, projectHref } from '../route.ts';
import { Choice, Confirm, Field } from '../ui/parts.tsx';
import { useResolvedTheme } from '../ui/theme.ts';
import { CanvasPlayer } from './CanvasPlayer.tsx';
import { useProject } from './context.ts';
import { FlowPreview } from './FlowPreview.tsx';
import { FlowTree } from './FlowTree.tsx';
import { useMediaLookup } from './media.ts';
import { NewFlowForm } from './NewFlowForm.tsx';

const COL = 330;
const ROW = 170;
const SIDES = { sourcePosition: Position.Right, targetPosition: Position.Left };

interface SectionData extends Record<string, unknown> {
  place: string;
  title: string;
  id: string;
  kind: string;
  first: boolean;
  nodes: number;
  lines: string[];
  problems: number;
}

interface OutsideData extends Record<string, unknown> {
  direction: 'in' | 'out';
  links: OutsideLink[];
}

function SectionCardView({ data, selected }: NodeProps<Node<SectionData, 'section'>>) {
  return (
    <div className={`section-card${selected ? ' selected' : ''}`}>
      <Handle type="target" position={Position.Left} className="handle-in" />
      <div className="section-head">
        {data.kind && <span className="section-kind">{data.kind}</span>}
        <span className="section-place">{data.place}</span>
        <span className="section-title">{data.title}</span>
      </div>
      <div className="section-meta">
        <span className="font-mono">{data.id}</span>
        <span>{data.nodes} 个节点</span>
        {data.first && <span className="section-chip">开头</span>}
        {data.problems > 0 && <span className="section-chip section-chip-warn">{data.problems} 个问题</span>}
      </div>
      {data.lines.length > 0 && (
        <div className="section-lines">
          {data.lines.map((l, i) => (
            <div key={i} className="truncate">
              {l}
            </div>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} className="handle-out" />
    </div>
  );
}

function OutsideView({ data }: NodeProps<Node<OutsideData, 'outside'>>) {
  return (
    <div className="section-outside">
      {data.direction === 'out' && <Handle type="target" position={Position.Left} className="handle-in" />}
      <div className="mb-1 flex items-center gap-1 text-[11px] text-muted-foreground">
        {data.direction === 'in' ? <ArrowRight className="size-3" /> : <ArrowLeft className="size-3 rotate-180" />}
        {data.direction === 'in' ? '从别处进来' : '去往别处'}
      </div>
      {data.links.map((l, i) => (
        <div key={i} className="truncate text-xs">
          <span className="text-muted-foreground">{l.place}</span> {l.title}
        </div>
      ))}
      {data.direction === 'in' && <Handle type="source" position={Position.Right} className="handle-out" />}
    </div>
  );
}

const nodeTypes = { section: SectionCardView, outside: OutsideView };

function Editor({ chapterId }: { chapterId: string }) {
  const { dir, values, nodeEditors, issues } = useProject();
  const theme = useResolvedTheme();
  const media = useMediaLookup(dir, values);
  const terms = termsOf(values);
  const names = useMemo(() => namesOf(values), [values]);
  const group = groupFlows(values).chapters.find((g) => g.chapter.id === chapterId);
  const graph = useMemo(() => chapterGraph(values, nodeEditors, chapterId), [values, nodeEditors, chapterId]);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [player, setPlayer] = useState<{ flow: string; key: number } | null>(null);
  const current = selected && graph.cards.some((c) => c.id === selected) ? selected : null;

  const nodes = useMemo<Node[]>(() => {
    if (!group) return [];
    const byId = new Map(group.sections.map((s) => [s.id, s.flow]));
    const maxDepth = Math.max(0, ...graph.cards.map((c) => c.depth));
    const problems = new Map<string, number>();
    for (const i of issues) {
      const id = issueTarget(i).flowId;
      if (id) problems.set(id, (problems.get(id) ?? 0) + 1);
    }
    const cards: Node[] = graph.cards.map((c) => {
      const flow: Raw = byId.get(c.id) ?? {};
      return {
        id: c.id,
        type: 'section',
        position: { x: c.depth * COL, y: c.row * ROW },
        data: {
          place: ordinal(terms.section, c.index),
          title: flowLabel(flow, c.id),
          id: c.id,
          kind: asText(flow.kind) ? names.kind(asText(flow.kind)) : '',
          first: c.index === 0,
          nodes: Object.keys((flow.nodes as object | undefined) ?? {}).length,
          lines: flowTexts(flow, 2).map((l) => l.text),
          problems: problems.get(c.id) ?? 0,
        } satisfies SectionData,
        selected: c.id === current,
        ...SIDES,
      };
    });
    const sides: Node[] = [];
    if (graph.entries.length)
      sides.push({
        id: 'outside:in',
        type: 'outside',
        position: { x: -COL, y: 0 },
        data: { direction: 'in', links: graph.entries } satisfies OutsideData,
        selectable: false,
      });
    if (graph.exits.length)
      sides.push({
        id: 'outside:out',
        type: 'outside',
        position: { x: (maxDepth + 1) * COL, y: 0 },
        data: { direction: 'out', links: graph.exits } satisfies OutsideData,
        selectable: false,
      });
    return [...cards, ...sides];
  }, [group, graph, terms.section, issues, current, names]);

  const edges = useMemo<Edge[]>(
    () => [
      ...graph.links.map((l, i) => ({
        id: `l${i}`,
        source: l.from,
        target: l.to,
        label: l.label,
        markerEnd: { type: MarkerType.ArrowClosed },
      })),
      ...[...new Set(graph.entries.map((l) => l.to))].map((to) => ({
        id: `in>${to}`,
        source: 'outside:in',
        target: to,
        className: 'section-edge-outside',
        markerEnd: { type: MarkerType.ArrowClosed },
      })),
      ...[...new Set(graph.exits.map((l) => l.from))].map((from) => ({
        id: `out<${from}`,
        source: from,
        target: 'outside:out',
        className: 'section-edge-outside',
        markerEnd: { type: MarkerType.ArrowClosed },
      })),
    ],
    [graph],
  );

  if (!group) {
    return (
      <main className="mx-auto flex max-w-5xl flex-col gap-2 px-6 py-6 text-sm">
        <p className="text-destructive">
          没有找到{terms.chapter} {chapterId}（可能已被删除）。
        </p>
        <a href={projectHref(dir)} className="text-primary">
          回到总览
        </a>
      </main>
    );
  }

  // 给侧边预览用：这一章里的连线和连到外面的线
  const mapEdges: MapEdge[] = [...graph.links, ...graph.exits, ...graph.entries].map((l) => ({
    ...l,
    missing: 'place' in l && l.place === '不存在',
  }));

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)_320px]">
      <aside className="flex min-h-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar px-3 py-3 text-sidebar-foreground">
        <FlowTree chapterId={chapterId} selection={[]} onPick={() => undefined} />
      </aside>
      <div className="canvas relative min-w-0">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          colorMode={theme}
          fitView
          fitViewOptions={{ maxZoom: 1 }}
          nodesDraggable={false}
          nodesConnectable={false}
          zoomOnDoubleClick={false}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, n) => {
            if (n.type === 'section') {
              setSelected(n.id);
              setCreating(false);
            }
          }}
          onNodeDoubleClick={(_, n) => {
            if (n.type === 'section') window.location.hash = flowHref(dir, n.id);
          }}
          onPaneClick={() => setSelected(null)}
        >
          <Background />
          <Controls showInteractive={false} />
          <Panel position="top-left" className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                setSelected(null);
                setCreating(true);
              }}
            >
              <Plus />
              新建{terms.section}
            </Button>
            {group.sections[0] && (
              <Button
                size="sm"
                variant="outline"
                title={`打开浮动试玩窗口，从这一${terms.chapter}的开头${terms.section}播`}
                onClick={() => setPlayer((p) => ({ flow: group.sections[0]?.id ?? '', key: (p?.key ?? 0) + 1 }))}
              >
                <MonitorPlay />
                预览这一{terms.chapter}
              </Button>
            )}
          </Panel>
        </ReactFlow>
        {!group.sections.length && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            这一{terms.chapter}还没有{terms.section}，点左上角"新建{terms.section}"
          </div>
        )}
      </div>
      {current ? (
        <FlowPreview
          flowId={current}
          edges={mapEdges}
          media={media}
          onSelect={(id) => {
            if (graph.cards.some((c) => c.id === id)) setSelected(id);
            else {
              const place = sectionPlace(values, id);
              window.location.hash = place ? chapterHref(dir, place.chapter.id) : flowHref(dir, id);
            }
          }}
          onPreview={() => setPlayer((p) => ({ flow: current, key: (p?.key ?? 0) + 1 }))}
          onClose={() => setSelected(null)}
        >
          <SectionControls chapterId={chapterId} flowId={current} onDeleted={() => setSelected(null)} />
        </FlowPreview>
      ) : (
        <aside className="flex flex-col overflow-y-auto border-l bg-background px-4 py-3">
          {creating ? (
            <>
              <h3 className="sticky top-0 z-20 -mx-4 -mt-3 mb-2 shrink-0 border-b bg-background px-4 py-3 text-xs font-semibold text-muted-foreground">
                新建{terms.section}
              </h3>
              <NewFlowForm
                chapterId={chapterId}
                onDone={() => setCreating(false)}
                onCreated={(id) => setSelected(id)}
              />
            </>
          ) : (
            <ChapterPanel chapterId={chapterId} onCreate={() => setCreating(true)} />
          )}
        </aside>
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

/** 小节在章内的顺序、所属章 */
function SectionControls({ chapterId, flowId, onDeleted }: { chapterId: string; flowId: string; onDeleted(): void }) {
  const { values, store } = useProject();
  const [deleting, setDeleting] = useState(false);
  const ref = findFlow(values, flowId);
  const remove = () => {
    if (!ref) return;
    const { edits, trashCopy } = removeSection(values, ref);
    if (trashCopy) void store.trash(`flows/${flowId}.yaml`, [ref.flow]);
    store.apply(`删除${terms.section}`, edits);
    onDeleted();
  };
  const terms = termsOf(values);
  const group = groupFlows(values).chapters.find((g) => g.chapter.id === chapterId);
  const index = group?.sections.findIndex((s) => s.id === flowId) ?? -1;
  const count = group?.sections.length ?? 0;
  const options = [
    ...chaptersOf(values).map((c, i) => ({ value: c.id, label: `${ordinal(terms.chapter, i)} ${c.title}` })),
  ];
  const move = (label: string, f: (m: Raw) => Raw) => store.apply(label, chapterEdit(store.values(), f));
  return (
    <div className="mb-3 rounded-lg border bg-muted/30 p-2.5">
      <div className="mb-2 flex items-center gap-1.5 text-xs">
        <span className="font-medium">{ordinal(terms.section, index)}</span>
        <span className="text-muted-foreground">
          共 {count} {terms.section}
          {index === 0 && `，是这一${terms.chapter}的开头`}
        </span>
        <span className="flex-1" />
        <Button
          size="icon-xs"
          variant="ghost"
          title={`往前挪一${terms.section}`}
          disabled={index <= 0}
          onClick={() => move(`调整${terms.section}的顺序`, (m) => shiftSection(m, flowId, -1))}
        >
          <ArrowUp />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          title={`往后挪一${terms.section}`}
          disabled={index < 0 || index >= count - 1}
          onClick={() => move(`调整${terms.section}的顺序`, (m) => shiftSection(m, flowId, 1))}
        >
          <ArrowDown />
        </Button>
      </div>
      <Field label={`所属${terms.chapter}`}>
        <Choice
          size="sm"
          value={chapterId}
          options={options}
          empty={`未分${terms.chapter}`}
          onChange={(v) => move(`换${terms.chapter}`, (m) => placeSection(m, flowId, v || null))}
        />
      </Field>
      <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDeleting(true)}>
        <Trash2 />
        删除这一{terms.section}
      </Button>
      <Confirm
        open={deleting}
        title={`删除${ordinal(terms.section, index)}"${ref ? flowLabel(ref.flow, flowId) : flowId}"？`}
        description={`这一${terms.section}的内容和画布都会删掉，文件移到工程里的 .trash 文件夹；也可以撤销。别处跳到这里的跳转会变成指向不存在的${terms.section}，检查里会提示。`}
        action="删除"
        onConfirm={remove}
        onClose={() => setDeleting(false)}
      />
    </div>
  );
}

/** 没选卡片时：这一章的名字、简介、顺序、删除 */
function ChapterPanel({ chapterId, onCreate }: { chapterId: string; onCreate(): void }) {
  const { dir, values, store } = useProject();
  const terms = termsOf(values);
  const all = chaptersOf(values);
  const index = all.findIndex((c) => c.id === chapterId);
  const chapter = all[index];
  const [deleting, setDeleting] = useState(false);
  if (!chapter) return null;
  const edit = (label: string, f: (m: Raw) => Raw, key?: string) =>
    store.apply(label, chapterEdit(store.values(), f), key);
  return (
    <>
      <h3 className="sticky top-0 z-20 -mx-4 -mt-3 mb-2 shrink-0 border-b bg-background px-4 py-3 text-xs font-semibold text-muted-foreground">
        {ordinal(terms.chapter, index)}
        <span className="ms-2 font-mono font-normal">{chapter.id}</span>
      </h3>
      <Field label={`${terms.chapter}名`}>
        <Input
          value={chapter.title}
          onChange={(e) =>
            e.target.value &&
            edit(
              `改${terms.chapter}名`,
              (m) => patchChapter(m, chapterId, { title: e.target.value }),
              `${chapterId}/title`,
            )
          }
        />
      </Field>
      <Field label="简介（给写作者看，可不填）">
        <Textarea
          value={chapter.summary}
          rows={3}
          onChange={(e) =>
            edit('改简介', (m) => patchChapter(m, chapterId, { summary: e.target.value }), `${chapterId}/summary`)
          }
        />
      </Field>
      <Button size="sm" className="mb-4 self-start" onClick={onCreate}>
        <Plus />
        新建{terms.section}
      </Button>
      <p className="mb-2 text-xs text-muted-foreground">
        点卡片看这一{terms.section}、调顺序或换{terms.chapter}；双击卡片打开{terms.section}的画布。第一个{terms.section}
        是这一{terms.chapter}的开头。
      </p>
      <div className="mt-2 flex flex-wrap gap-2 border-t pt-3">
        <Button
          size="sm"
          variant="outline"
          disabled={index <= 0}
          onClick={() => edit(`调整${terms.chapter}的顺序`, (m) => shiftChapter(m, chapterId, -1))}
        >
          <ArrowUp />
          往前挪
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={index >= all.length - 1}
          onClick={() => edit(`调整${terms.chapter}的顺序`, (m) => shiftChapter(m, chapterId, 1))}
        >
          <ArrowDown />
          往后挪
        </Button>
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDeleting(true)}>
          <Trash2 />
          删除这一{terms.chapter}
        </Button>
      </div>
      <Confirm
        open={deleting}
        title={`删除${ordinal(terms.chapter, index)} ${chapter.title}？`}
        description={`里面的 ${chapter.sections.length} 个${terms.section}变成"未分${terms.chapter}"，内容不删。可以撤销。`}
        action="删除"
        onConfirm={() => {
          edit(`删除${terms.chapter}`, (m) => removeChapter(m, chapterId));
          window.location.hash = projectHref(dir);
        }}
        onClose={() => setDeleting(false)}
      />
    </>
  );
}

export function ChapterCanvas({ chapterId }: { chapterId: string }) {
  return (
    <ReactFlowProvider>
      <Editor chapterId={chapterId} />
    </ReactFlowProvider>
  );
}
