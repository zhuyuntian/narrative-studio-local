/** 画布上的操作：加节点、连线、删除、复制粘贴、排版。改动都进同一条撤销记录 */
import { useMemo } from 'react';
import { useReactFlow } from '@xyflow/react';
import { asText } from '@studio/kernel';
import {
  addNode,
  deleteNodes,
  END,
  freeNodeId,
  nodesOf,
  pasteNodes,
  portPath,
  renameNode,
  setPort,
  type Clip,
} from '../model/flow-ops.ts';
import { autoLayout, COLUMN, layoutDoc, positionsFor, type Positions } from '../model/layout.ts';
import { getIn } from '../model/paths.ts';
import { findFlow, layoutPath, replaceFlow } from '../model/project.ts';
import type { Edits } from '../model/store.ts';
import { useProject } from './context.ts';

/** 同一个页面里跨画布共用的剪贴板 */
let clipboard: Clip | null = null;

const round = (positions: Positions): Positions =>
  Object.fromEntries(Object.entries(positions).map(([id, p]) => [id, { x: Math.round(p.x), y: Math.round(p.y) }]));

export type Select = (next: string[] | ((prev: string[]) => string[])) => void;

export function useFlowActions(flowId: string, selection: readonly string[], select: Select) {
  const project = useProject();
  const rf = useReactFlow();
  const { store, portsOf, nodeEditors } = project;

  return useMemo(() => {
    /** 画布上现在的位置（含没存过、自动排出来的） */
    const currentPositions = (): Positions => {
      const values = store.values();
      const ref = findFlow(values, flowId);
      const base = ref ? positionsFor(ref.flow, values[layoutPath(flowId)], portsOf) : {};
      for (const n of rf.getNodes()) base[n.id] = n.position;
      return base;
    };

    const commit = (
      label: string,
      change: (flow: Record<string, unknown>) => Record<string, unknown>,
      positions?: Positions,
    ) => {
      const values = store.values();
      const ref = findFlow(values, flowId);
      if (!ref) return;
      const edits: Edits = replaceFlow(values, ref, change(ref.flow));
      if (positions) edits[layoutPath(flowId)] = layoutDoc(round(positions));
      store.apply(label, edits);
    };

    /** at：放在画布上的这个位置；afterId：接在这个节点后面（右键节点添加时） */
    const addNodeOfType = (type: string, at?: { x: number; y: number }, afterId?: string) => {
      const editor = nodeEditors.get(type);
      const ref = findFlow(store.values(), flowId);
      if (!editor || !ref) return;
      const id = freeNodeId(ref.flow, 'n');
      const positions = currentPositions();
      // 点卡片库添加、且正好选中一个节点时：接在它后面，并连上它第一个空着的出口
      const after = afterId ?? (!at && selection.length === 1 ? selection[0] : undefined);
      const afterNode = after ? nodesOf(ref.flow)[after] : undefined;
      const freePort = afterNode ? portsOf(afterNode).find((p) => asText(getIn(afterNode, p.path)) === END) : undefined;
      let position = at;
      if (!position && after && positions[after]) position = { x: positions[after].x + COLUMN, y: positions[after].y };
      if (!position) {
        const box = document.querySelector('.react-flow')?.getBoundingClientRect();
        position = box
          ? rf.screenToFlowPosition({ x: box.left + box.width / 2 - 160, y: box.top + box.height / 3 })
          : { x: 0, y: 0 };
      }
      commit(
        `添加${editor.label}`,
        (flow) => {
          let out = addNode(flow, editor.create(project.context(flowId)), id);
          if (after && freePort) out = setPort(out, after, freePort.path, id);
          return out;
        },
        { ...positions, [id]: position },
      );
      select([id]);
      // 点卡片库添加的新节点不在视野里时把画面移过去（拖进来的本来就在视野里）
      const placed = position;
      if (!at)
        setTimeout(() => {
          const box = document.querySelector('.react-flow')?.getBoundingClientRect();
          if (!box) return;
          const tl = rf.screenToFlowPosition({ x: box.left, y: box.top });
          const br = rf.screenToFlowPosition({ x: box.right, y: box.bottom });
          const visible = placed.x >= tl.x && placed.x + 320 <= br.x && placed.y >= tl.y && placed.y + 100 <= br.y;
          if (!visible) void rf.setCenter(placed.x + 160, placed.y + 75, { zoom: rf.getZoom(), duration: 250 });
        }, 30);
    };

    const connect = (source: string, handle: string, target: string) =>
      commit('连线', (flow) => setPort(flow, source, portPath(handle), target));

    const remove = (nodeIds: readonly string[], edges: readonly { source: string; sourceHandle?: string | null }[]) => {
      const gone = new Set(nodeIds);
      const positions = currentPositions();
      for (const id of nodeIds) delete positions[id];
      commit(
        nodeIds.length ? '删除节点' : '删除连线',
        (flow) => {
          let out = flow;
          for (const e of edges)
            if (!gone.has(e.source) && e.sourceHandle) out = setPort(out, e.source, portPath(e.sourceHandle), END);
          return nodeIds.length ? deleteNodes(out, nodeIds, portsOf) : out;
        },
        nodeIds.length ? positions : undefined,
      );
      if (nodeIds.length) select([]);
    };

    const copy = () => {
      const ref = findFlow(store.values(), flowId);
      if (!ref || !selection.length) return;
      const nodes = nodesOf(ref.flow);
      const positions = currentPositions();
      clipboard = {
        nodes: Object.fromEntries(selection.flatMap((id) => (nodes[id] ? [[id, nodes[id]]] : []))),
        positions: Object.fromEntries(selection.flatMap((id) => (positions[id] ? [[id, positions[id]]] : []))),
      };
    };

    const paste = () => {
      const clip = clipboard;
      const ref = findFlow(store.values(), flowId);
      if (!clip || !ref || !Object.keys(clip.nodes).length) return;
      const { flow, idMap } = pasteNodes(ref.flow, clip, portsOf);
      const positions = currentPositions();
      for (const [from, to] of Object.entries(idMap)) {
        const p = clip.positions[from] ?? { x: 0, y: 0 };
        positions[to] = { x: p.x + 40, y: p.y + 40 };
      }
      commit('粘贴', () => flow, positions);
      select(Object.values(idMap));
    };

    const arrange = () => {
      const ref = findFlow(store.values(), flowId);
      if (!ref) return;
      const heights = Object.fromEntries(rf.getNodes().map((n) => [n.id, n.measured?.height ?? 150]));
      commit('自动排版', (flow) => flow, autoLayout(ref.flow, portsOf, heights));
      setTimeout(() => void rf.fitView({ maxZoom: 1, duration: 200 }), 50);
    };

    const move = (moved: readonly { id: string; position: { x: number; y: number } }[]) => {
      const positions = currentPositions();
      for (const m of moved) positions[m.id] = m.position;
      commit('移动节点', (flow) => flow, positions);
    };

    const setStart = (nodeId: string) => commit('设为开头', (flow) => ({ ...flow, start: nodeId }));

    /** 改节点名：连线、开头、坐标一起改，作为一步撤销 */
    const rename = (from: string, to: string) => {
      const positions = currentPositions();
      const p = positions[from];
      delete positions[from];
      if (p) positions[to] = p;
      commit('改节点名', (flow) => renameNode(flow, from, to, portsOf), positions);
      select([to]);
    };

    return {
      addNodeOfType,
      connect,
      remove,
      copy,
      paste,
      arrange,
      move,
      setStart,
      rename,
      canPaste: () => !!clipboard,
    };
  }, [store, flowId, portsOf, nodeEditors, rf, selection, select, project]);
}

export type FlowActions = ReturnType<typeof useFlowActions>;
