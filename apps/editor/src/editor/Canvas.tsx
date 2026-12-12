/** 剧情画布：节点卡片与连线。数据都来自原始文档，画布只在拖动时临时保存位置 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import {
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  useReactFlow,
  useUpdateNodeInternals,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react';
import { Image, LayoutGrid, MonitorPlay } from 'lucide-react';
import { asText } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { unitWords } from '../model/chapters.ts';
import { END, nodesOf, portKey } from '../model/flow-ops.ts';
import { issuesOfFlow } from '../model/issues.ts';
import { positionsFor } from '../model/layout.ts';
import { getIn } from '../model/paths.ts';
import { characterRefs, layoutPath, type Raw } from '../model/project.ts';
import { screenOf } from '../model/screen.ts';
import { nodeVisuals } from '../model/visuals.ts';
import { flowHref } from '../route.ts';
import { useResolvedTheme } from '../ui/theme.ts';
import type { FlowActions, Select } from './actions.ts';
import { useProject } from './context.ts';
import { CanvasPlayer } from './CanvasPlayer.tsx';
import { useMediaLookup } from './media.ts';
import { NodeCard, type CardNode } from './NodeCard.tsx';
import { NodeMenu } from './NodeMenu.tsx';
import { QuickNodeEditor } from './QuickNodeEditor.tsx';

export const DND_TYPE = 'application/x-studio-node';
const nodeTypes = { card: NodeCard };
const THUMBS_KEY = 'studio.canvas.thumbs';
/** 每个节点最多显示几张缩略图 */
const MAX_THUMBS = 3;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

interface Props {
  flowId: string;
  flow: Raw;
  selection: readonly string[];
  select: Select;
  actions: FlowActions;
}

export function Canvas({ flowId, flow, selection, select, actions }: Props) {
  const project = useProject();
  const { dir, portsOf, nodeEditors, values, issues } = project;
  const rf = useReactFlow();
  const theme = useResolvedTheme();
  const updateInternals = useUpdateNodeInternals();
  const ctx = useMemo(() => project.context(flowId), [project, flowId]);
  const layout = values[layoutPath(flowId)];
  const positions = useMemo(() => positionsFor(flow, layout, portsOf), [flow, layout, portsOf]);
  const found = useMemo(() => issuesOfFlow(issues, flowId), [issues, flowId]);
  const media = useMediaLookup(dir, values);
  const screen = screenOf(values);
  const people = useMemo(() => new Map(characterRefs(values).map((c) => [c.id, c.value])), [values]);
  const [thumbsOn, setThumbsOn] = useState(() => localStorage.getItem(THUMBS_KEY) !== '0');
  /** 浮动试玩窗口：从哪个节点开始；每点一次"预览"重新开始 */
  const [preview, setPreview] = useState<{ node: string | undefined; key: number } | null>(null);
  const [quickClosed, setQuickClosed] = useState<string | null>(null);
  const quickNode = selection.length === 1 && selection[0] !== quickClosed ? selection[0] : undefined;
  const openPreview = () =>
    setPreview((p) => ({ node: selection.length === 1 ? selection[0] : undefined, key: (p?.key ?? 0) + 1 }));
  const toggleThumbs = () => {
    localStorage.setItem(THUMBS_KEY, thumbsOn ? '0' : '1');
    setThumbsOn(!thumbsOn);
  };

  const derivedNodes = useMemo<CardNode[]>(
    () =>
      Object.entries(nodesOf(flow)).map(([id, node]) => ({
        id,
        type: 'card',
        position: positions[id] ?? { x: 0, y: 0 },
        data: {
          nodeId: id,
          node,
          editor: nodeEditors.get(asText(node.type)),
          ctx,
          isStart: flow.start === id,
          issues: found.nodes.get(id) ?? [],
          ports: portsOf(node),
          thumbs: thumbsOn
            ? nodeVisuals(node, people)
                .slice(0, MAX_THUMBS)
                .map((v) => {
                  const m = media(v.asset);
                  return { ...v, name: m.name, url: m.url, note: m.note, placeholder: m.placeholder };
                })
            : [],
          ratio: screen.width / screen.height,
        },
      })),
    [flow, positions, nodeEditors, ctx, found, portsOf, thumbsOn, people, media, screen.width, screen.height],
  );

  const derivedEdges = useMemo<Edge[]>(() => {
    const nodes = nodesOf(flow);
    return Object.entries(nodes).flatMap(([id, node]) =>
      portsOf(node).flatMap((port) => {
        const target = asText(getIn(node, port.path));
        if (!target || target === END || !nodes[target]) return [];
        const handle = portKey(port.path);
        return [
          {
            id: `${id}>${handle}`,
            source: id,
            sourceHandle: handle,
            target,
            targetHandle: 'in',
            markerEnd: { type: MarkerType.ArrowClosed },
          },
        ];
      }),
    );
  }, [flow, portsOf]);

  const [nodes, setNodes] = useState<CardNode[]>(derivedNodes);
  const [edges, setEdges] = useState<Edge[]>(derivedEdges);
  const selected = useMemo(() => new Set(selection), [selection]);

  // 文档变了就重新生成；保留测量好的尺寸，正在拖动的节点保留拖动中的位置
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return derivedNodes.map((n) => {
        const o = old.get(n.id);
        return {
          ...n,
          selected: selected.has(n.id),
          ...(o?.measured ? { measured: o.measured } : {}),
          ...(o?.dragging ? { position: o.position, dragging: true } : {}),
        };
      });
    });
    // 出口会随内容增减（如加一个选项），节点对象也是新生成的：让画布重新量一遍出口位置，否则连线画不出来
    const frame = requestAnimationFrame(() => updateInternals(derivedNodes.map((n) => n.id)));
    return () => cancelAnimationFrame(frame);
  }, [derivedNodes, selected, updateInternals]);

  useEffect(() => {
    setEdges((prev) => {
      const on = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return derivedEdges.map((e) => ({ ...e, selected: on.has(e.id) }));
    });
  }, [derivedEdges]);

  // 选中的节点被删掉（撤销、在别处删除）后从 selection 里去掉
  useEffect(() => {
    const ids = nodesOf(flow);
    if (selection.some((id) => !(id in ids))) select((prev) => prev.filter((id) => id in ids));
  }, [flow, selection, select]);

  // 复制粘贴（输入框里不接管）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'c' && selection.length) actions.copy();
      else if (key === 'v' && actions.canPaste()) actions.paste();
      else if (key === 'a') select(Object.keys(nodesOf(flow)));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, selection, select, flow]);

  // 右键菜单：空白处添加在点的位置；节点上添加接在它后面
  const wrap = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; at: { x: number; y: number }; after?: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (e: MouseEvent | globalThis.MouseEvent, after?: string) => {
    e.preventDefault();
    const box = wrap.current?.getBoundingClientRect();
    if (!box) return;
    setMenu({
      x: e.clientX - box.left,
      y: e.clientY - box.top,
      at: rf.screenToFlowPosition({ x: e.clientX - 20, y: e.clientY - 20 }),
      ...(after ? { after } : {}),
    });
  };

  const onDrop = (e: DragEvent) => {
    const type = e.dataTransfer.getData(DND_TYPE);
    if (!type) return;
    e.preventDefault();
    actions.addNodeOfType(type, rf.screenToFlowPosition({ x: e.clientX - 20, y: e.clientY - 20 }));
  };

  return (
    <div ref={wrap} className="canvas relative min-w-0" onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={(changes: NodeChange<CardNode>[]) => {
          // 选中状态只有一个来源（selection）：画布上的点选、框选都转成对 selection 的修改，
          // 节点上的 selected 再由上面的 effect 按 selection 生成，两边不会对不上
          const picks = changes.filter((c) => c.type === 'select');
          const rest = changes.filter((c) => c.type !== 'select');
          if (rest.length) setNodes((ns) => applyNodeChanges(rest, ns));
          if (picks.length)
            select((prev) => {
              const next = new Set(prev);
              for (const c of picks) {
                if (c.selected) next.add(c.id);
                else next.delete(c.id);
              }
              return next.size === prev.length && prev.every((id) => next.has(id)) ? prev : [...next];
            });
        }}
        onEdgesChange={(changes: EdgeChange[]) => setEdges((es) => applyEdgeChanges(changes, es))}
        onConnect={(c) => c.sourceHandle && actions.connect(c.source, c.sourceHandle, c.target)}
        onDelete={({ nodes: gone, edges: cut }) =>
          actions.remove(
            gone.map((n) => n.id),
            cut,
          )
        }
        onNodeDragStop={(_e, _node, dragged) => actions.move(dragged)}
        onNodeClick={() => setQuickClosed(null)}
        onPaneContextMenu={(e) => openMenu(e)}
        onNodeContextMenu={(e, node) => {
          select([node.id]);
          openMenu(e, node.id);
        }}
        onMoveStart={closeMenu}
        onNodeDoubleClick={(_e, node) => {
          const target = node.data.editor?.target?.(node.data.node);
          if (target) window.location.hash = flowHref(dir, target);
        }}
        deleteKeyCode={['Delete', 'Backspace']}
        colorMode={theme}
        connectionRadius={40}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        minZoom={0.2}
      >
        <Background gap={20} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable />
        <Panel
          position="top-left"
          className="flex items-center gap-3 rounded-lg bg-background/85 px-2 py-1.5 shadow-sm ring-1 ring-foreground/10 backdrop-blur"
        >
          <Button variant="outline" size="sm" onClick={actions.arrange}>
            <LayoutGrid />
            自动排版
          </Button>
          <Button
            variant={thumbsOn ? 'secondary' : 'outline'}
            size="sm"
            title="节点上显示这一段用到的背景、视频、立绘"
            onClick={toggleThumbs}
          >
            <Image />
            缩略图
          </Button>
          <Button
            variant="outline"
            size="sm"
            title={`打开浮动试玩窗口：选中一个节点时从它开始，否则从${unitWords(values).self}的开头；再点一次重新开始`}
            onClick={openPreview}
          >
            <MonitorPlay />
            {selection.length === 1 ? '从选中节点预览' : '预览'}
          </Button>
          <span className="text-xs text-muted-foreground">
            右键添加节点；拖动空白处平移；Shift 拖动框选；Ctrl 点击多选；Delete 删除；Ctrl+C / Ctrl+V 复制粘贴
          </span>
        </Panel>
      </ReactFlow>
      {quickNode && (
        <QuickNodeEditor key={quickNode} flowId={flowId} nodeId={quickNode} onClose={() => setQuickClosed(quickNode)} />
      )}
      {preview && (
        <CanvasPlayer
          flowId={flowId}
          startNode={preview.node}
          startKey={preview.key}
          scope={[flowId]}
          onClose={() => setPreview(null)}
        />
      )}
      {menu && (
        <NodeMenu
          x={menu.x}
          y={menu.y}
          {...(menu.after ? { after: menu.after } : {})}
          onPick={(type) =>
            menu.after ? actions.addNodeOfType(type, undefined, menu.after) : actions.addNodeOfType(type, menu.at)
          }
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
