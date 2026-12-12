import type { Issue } from '@studio/kernel';
import { issueTarget } from '../model/issues.ts';
import { flowHref } from '../route.ts';
import { Severity } from '../ui/parts.tsx';

/** 问题列表；能对应到剧情图或节点的可以点击跳过去 */
export function IssueList({ dir, issues, empty }: { dir: string; issues: readonly Issue[]; empty?: string }) {
  if (!issues.length) return empty ? <p className="text-sm text-muted-foreground">{empty}</p> : null;
  return (
    <ul className="mb-3 flex flex-col gap-1.5 text-sm">
      {issues.map((i, n) => {
        const t = issueTarget(i);
        const text = `${i.where}：${i.message}`;
        return (
          <li key={n} className="flex items-baseline gap-2">
            <Severity level={i.severity} />
            {t.flowId ? (
              <a
                href={flowHref(dir, t.flowId, t.nodeId)}
                className="text-foreground hover:text-primary hover:underline"
              >
                {text}
              </a>
            ) : (
              <span>{text}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
