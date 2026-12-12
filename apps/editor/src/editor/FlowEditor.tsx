/** 一张剧情图的编辑界面：左边剧情图树（每张图下列出节点）与节点卡片库，中间画布，右边属性面板 */
import { useCallback, useEffect, useState, type SetStateAction } from 'react';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import { Button } from '@studio/ui/components/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/ui/components/tooltip';
import { unitWords } from '../model/chapters.ts';
import { findFlow } from '../model/project.ts';
import { projectHref } from '../route.ts';
import { useFlowActions, type FlowActions } from './actions.ts';
import { Canvas, DND_TYPE } from './Canvas.tsx';
import { useProject } from './context.ts';
import { FlowTree } from './FlowTree.tsx';
import { Inspector } from './Inspector.tsx';
import { NODE_GROUPS } from './NodeMenu.tsx';

function NodeLibrary({ actions }: { actions: FlowActions }) {
  const { nodeEditors } = useProject();
  const all = [...nodeEditors.entries()];
  return (
    <section aria-label="节点库" className="mt-3 flex min-h-0 flex-1 flex-col border-t border-sidebar-border pt-3">
      <h3 className="shrink-0 px-1 text-xs font-semibold tracking-wide text-sidebar-foreground/70">节点</h3>
      <p className="mt-1 px-1 text-xs text-muted-foreground">
        拖到画布上、在画布上右键；或选中一个节点后点击，接在它后面
      </p>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {NODE_GROUPS.map(([group, label]) => (
          <div key={group}>
            <div className="mt-3 mb-1 px-1 text-xs text-muted-foreground">{label}</div>
            <div className="flex flex-col gap-1">
              {all
                .filter(([, e]) => e.group === group)
                .map(([type, e]) => (
                  <Tooltip key={type}>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          className={`library-item group-${group}`}
                          draggable
                          onDragStart={(ev) => {
                            ev.dataTransfer.setData(DND_TYPE, type);
                            ev.dataTransfer.effectAllowed = 'move';
                          }}
                          onClick={() => actions.addNodeOfType(type)}
                          aria-label={e.description}
                        />
                      }
                    >
                      {e.label}
                    </TooltipTrigger>
                    <TooltipContent side="right">{e.description}</TooltipContent>
                  </Tooltip>
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Editor({ flowId, nodeId }: { flowId: string; nodeId: string | undefined }) {
  const { dir, values } = useProject();
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(`studio.sidebar.${dir}`) !== 'closed');
  const rf = useReactFlow();
  const [selection, setSelection] = useState<string[]>(nodeId ? [nodeId] : []);
  const select = useCallback((next: SetStateAction<string[]>) => setSelection(next), []);
  const actions = useFlowActions(flowId, selection, select);
  const ref = findFlow(values, flowId);

  /** 把节点移到画布中间（缩放不变，太小时放大到能看清） */
  const center = useCallback(
    (id: string) => {
      const node = rf.getNode(id);
      if (!node) return;
      const w = node.measured?.width ?? 320;
      const h = node.measured?.height ?? 150;
      const zoom = Math.max(rf.getZoom(), 0.8);
      // 节点下方还要放快捷编辑框，一起留在可见范围内。
      const quickWidth = Math.max(0, Math.min(440, window.innerWidth - (sidebarOpen ? 220 : 40) - 440 - 16));
      const quickHeight = (quickWidth * 3) / 4;
      void rf.setCenter(node.position.x + w / 2, node.position.y + h / 2 + (quickHeight + 12) / (2 * zoom), {
        zoom,
        duration: 300,
      });
    },
    [rf, sidebarOpen],
  );

  // 从问题列表或别的剧情图的节点树点进来时选中并居中那个节点
  useEffect(() => {
    if (!nodeId) return;
    setSelection([nodeId]);
    const timer = setTimeout(() => center(nodeId), 100);
    return () => clearTimeout(timer);
  }, [nodeId, center]);

  const pick = (id: string) => {
    setSelection([id]);
    center(id);
  };

  if (!ref) {
    return (
      <main className="mx-auto flex max-w-5xl flex-col gap-2 px-6 py-6 text-sm">
        <p className="text-destructive">
          没有找到{unitWords(values).name} {flowId}（可能已被删除）。
        </p>
        <a href={projectHref(dir)} className="text-primary">
          回到总览
        </a>
      </main>
    );
  }
  return (
    <div
      className="grid min-h-0 flex-1"
      style={{ gridTemplateColumns: `${sidebarOpen ? 220 : 40}px minmax(0,1fr) 440px` }}
    >
      <aside
        aria-label="剧情导航与节点库"
        className="flex min-h-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
      >
        <div className="flex shrink-0 items-center justify-end px-1 py-1">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={sidebarOpen ? '收起左侧栏' : '展开左侧栏'}
            title={sidebarOpen ? '收起左侧栏' : '展开左侧栏'}
            aria-expanded={sidebarOpen}
            onClick={() => {
              setSidebarOpen(!sidebarOpen);
              localStorage.setItem(`studio.sidebar.${dir}`, sidebarOpen ? 'closed' : 'open');
            }}
          >
            {sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
          </Button>
        </div>
        {sidebarOpen && (
          <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
            <FlowTree bounded flowId={flowId} selection={selection} onPick={pick} />
            <NodeLibrary actions={actions} />
          </div>
        )}
      </aside>
      <Canvas flowId={flowId} flow={ref.flow} selection={selection} select={select} actions={actions} />
      <Inspector flowRef={ref} selection={selection} actions={actions} />
    </div>
  );
}

export function FlowEditor({ flowId, nodeId }: { flowId: string; nodeId: string | undefined }) {
  return (
    <ReactFlowProvider>
      <Editor flowId={flowId} nodeId={nodeId} />
    </ReactFlowProvider>
  );
}
