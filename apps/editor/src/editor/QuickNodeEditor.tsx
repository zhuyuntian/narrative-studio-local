/** 选中卡片下方的快捷编辑框，复用属性面板的字段控件与保存、撤销路径。 */
import { useEffect } from 'react';
import { useInternalNode, useReactFlow, useStore, useViewport } from '@xyflow/react';
import { X } from 'lucide-react';
import { asRecord, asText } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { nodesOf, updateNode } from '../model/flow-ops.ts';
import { setIn } from '../model/paths.ts';
import { findFlow } from '../model/project.ts';
import { editFlow, useProject } from './context.ts';
import { NodeFields } from './NodeFields.tsx';

export function QuickNodeEditor({ flowId, nodeId, onClose }: { flowId: string; nodeId: string; onClose(): void }) {
  const { values, nodeEditors, store } = useProject();
  const internal = useInternalNode(nodeId);
  const viewport = useViewport();
  const rf = useReactFlow();
  const canvasWidth = useStore((state) => state.width);
  const canvasHeight = useStore((state) => state.height);
  const flow = findFlow(values, flowId)?.flow;
  const node = flow ? nodesOf(flow)[nodeId] : undefined;
  const editor = node ? nodeEditors.get(asText(node.type)) : undefined;
  const width = Math.max(0, Math.min(440, canvasWidth - 16, ((canvasHeight - 16) * 4) / 3));
  const height = (width * 3) / 4;
  useEffect(() => {
    const selected = rf.getInternalNode(nodeId);
    if (!selected || !canvasHeight) return;
    const view = rf.getViewport();
    const bottom = (selected.internals.positionAbsolute.y + (selected.measured.height ?? 0)) * view.zoom + view.y;
    const overflow = bottom + 12 + height + 8 - canvasHeight;
    if (overflow > 0) void rf.setViewport({ ...view, y: view.y - overflow }, { duration: 180 });
  }, [nodeId, canvasHeight, height, rf]);
  if (!node || !editor || !internal || !canvasWidth || !canvasHeight) return null;

  const anchorX = internal.internals.positionAbsolute.x * viewport.zoom + viewport.x;
  const anchorY =
    (internal.internals.positionAbsolute.y + (internal.measured.height ?? 0)) * viewport.zoom + viewport.y + 12;
  // 通常在卡片下方；靠近画布边缘时收回可见范围，保持文字大小不随缩放变化。
  const left = Math.max(8, Math.min(anchorX, canvasWidth - width - 8));
  const top = Math.max(8, Math.min(anchorY, canvasHeight - height - 8));
  const change = (key: string, value: unknown) =>
    editFlow(
      store,
      flowId,
      '修改节点',
      (flow) => updateNode(flow, nodeId, asRecord(setIn(nodesOf(flow)[nodeId] ?? {}, [key], value))),
      `${flowId}/${nodeId}/${key}`,
    );

  return (
    <section
      aria-label="快捷编辑"
      className="nodrag nopan nowheel absolute z-40 flex flex-col overflow-hidden rounded-xl border border-primary/30 bg-background text-foreground shadow-xl"
      style={{ left, top, width, height }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
        if (event.key === 'Escape' || event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation();
      }}
    >
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
          快捷编辑 · {editor.label} · {asText(node.title) || nodeId}
        </h3>
        <Button variant="ghost" size="icon-xs" aria-label="关闭快捷编辑" title="关闭快捷编辑" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pt-3">
        <NodeFields fields={editor.fields} node={node} flowId={flowId} onChange={change} />
      </div>
    </section>
  );
}
