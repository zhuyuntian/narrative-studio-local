/** 工程页面共用的数据：文档、检查结果、模块声明，以及常用的改动操作 */
import { createContext, useContext } from 'react';
import type { EditorContext, EffectEditor, Issue, ModuleDef, NodeEditor } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { findFlow, replaceFlow, type CheckSummary, type Raw } from '../model/project.ts';
import type { ProjectStore, StoreState } from '../model/store.ts';
import type { PortsOf } from '../model/flow-ops.ts';

export interface Project {
  dir: string;
  store: ProjectStore;
  state: StoreState;
  values: DocValues;
  defs: ModuleDef[];
  nodeEditors: Map<string, NodeEditor>;
  effectEditors: Map<string, EffectEditor>;
  portsOf: PortsOf;
  issues: Issue[];
  /** 最近一次能编译时的变量与结局列表 */
  summary: CheckSummary | null;
  /** 当前剧情图下的提示信息 */
  context(flowId: string): EditorContext;
}

export const ProjectContext = createContext<Project | null>(null);

export function useProject(): Project {
  const p = useContext(ProjectContext);
  if (!p) throw new Error('useProject 只能在工程页面里用');
  return p;
}

/** 改一张剧情图（读最新的内容，避免拿到过期的数据） */
export function editFlow(
  store: ProjectStore,
  flowId: string,
  label: string,
  change: (flow: Raw) => Raw,
  coalesce?: string,
): void {
  const values = store.values();
  const ref = findFlow(values, flowId);
  if (!ref) return;
  const next = change(ref.flow);
  if (next !== ref.flow) store.apply(label, replaceFlow(values, ref, next), coalesce);
}
