/** 把检查问题对应到剧情图和节点（按问题里的 where，例如 "剧情图 ch1 / 节点 n2 / 第 3 步"） */
import type { Issue } from '@studio/kernel';
import { flowLabel } from './project.ts';

export interface IssueTarget {
  flowId?: string;
  nodeId?: string;
}

const WHERE = /^剧情图 ([^\s/]+)(?: \/ 节点 ([^\s/]+))?/;

export function issueTarget(issue: Issue): IssueTarget {
  const m = WHERE.exec(issue.where);
  if (!m) return {};
  return { ...(m[1] ? { flowId: m[1] } : {}), ...(m[2] ? { nodeId: m[2] } : {}) };
}

export interface FlowIssues {
  /** 剧情图整体的问题 */
  flow: Issue[];
  /** 节点 id → 问题 */
  nodes: Map<string, Issue[]>;
}

export function issuesOfFlow(issues: readonly Issue[], flowId: string): FlowIssues {
  const out: FlowIssues = { flow: [], nodes: new Map() };
  for (const i of issues) {
    const t = issueTarget(i);
    if (t.flowId !== flowId) continue;
    if (!t.nodeId) out.flow.push(i);
    else out.nodes.set(t.nodeId, [...(out.nodes.get(t.nodeId) ?? []), i]);
  }
  return out;
}

export const countBySeverity = (issues: readonly Issue[]) => ({
  errors: issues.filter((i) => i.severity === 'error').length,
  warnings: issues.filter((i) => i.severity === 'warning').length,
});

/** 问题属于哪一块，以及点它跳到哪个页面 */
export interface IssueArea {
  /** 分组用的键，如 flow:ch1、character:lin、settings、assets */
  key: string;
  label: string;
  page: 'flow' | 'character' | 'settings' | 'assets' | 'none';
  flowId?: string;
  nodeId?: string;
  characterId?: string;
}

const asId = (v: unknown) => (typeof v === 'string' ? v : '');

export function issueArea(issue: Issue, values: Record<string, unknown>): IssueArea {
  const t = issueTarget(issue);
  if (t.flowId) {
    const title = flowTitle(values, t.flowId);
    return { key: `flow:${t.flowId}`, label: `剧情图 ${title}`, page: 'flow', ...t };
  }
  const file = issue.loc?.file ?? '';
  if (file.startsWith('characters/')) {
    const doc = values[file] as Record<string, unknown> | undefined;
    const id = asId(doc?.id);
    const name = asId(doc?.name) || id || file;
    return {
      key: `character:${file}`,
      label: `角色 ${name}`,
      page: id ? 'character' : 'none',
      ...(id ? { characterId: id } : {}),
    };
  }
  if (file === 'assets.yaml' || /^素材/.test(issue.where)) return { key: 'assets', label: '素材', page: 'assets' };
  if (file === 'project.yaml' || file.startsWith('modules/') || /^(project|模块|终局)/.test(issue.where))
    return { key: 'settings', label: '工程与模块设置', page: 'settings' };
  return { key: 'other', label: file || '其他', page: 'none' };
}

function flowTitle(values: Record<string, unknown>, flowId: string): string {
  for (const [path, doc] of Object.entries(values)) {
    if (!path.startsWith('flows/') || !Array.isArray(doc)) continue;
    for (const f of doc as Record<string, unknown>[]) if (f && f.id === flowId) return flowLabel(f, flowId);
  }
  return flowId;
}
