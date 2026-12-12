/** 检查面板：全部问题按所在位置分组，可以只看错误或警告、按文字查找；点一条跳到对应的页面 */
import { useMemo, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import type { Issue } from '@studio/kernel';
import { Badge } from '@studio/ui/components/badge';
import { Input } from '@studio/ui/components/input';
import { useProject } from '../editor/context.ts';
import { eventHints } from '../model/events.ts';
import { countBySeverity, issueArea, type IssueArea } from '../model/issues.ts';
import { namesOf } from '../model/names.ts';
import { assetsHref, charactersHref, flowHref, playHref, settingsHref } from '../route.ts';
import { Choice, Severity } from '../ui/parts.tsx';

const hrefOf = (dir: string, a: IssueArea): string | null => {
  switch (a.page) {
    case 'flow':
      return a.flowId ? flowHref(dir, a.flowId, a.nodeId) : null;
    case 'character':
      return charactersHref(dir, a.characterId);
    case 'settings':
      return settingsHref(dir);
    case 'assets':
      return assetsHref(dir);
    default:
      return null;
  }
};

/** 分组顺序：工程设置、角色、剧情图、素材、其他 */
const ORDER = ['settings', 'character', 'flow', 'assets', 'other'];
const rank = (key: string) => ORDER.indexOf(key.split(':')[0] ?? 'other');

export function CheckPage() {
  const { dir, issues, values } = useProject();
  const [level, setLevel] = useState('');
  const [text, setText] = useState('');
  const { errors, warnings } = countBySeverity(issues);
  const names = useMemo(() => namesOf(values), [values]);
  const hints = useMemo(() => eventHints(values, names), [values, names]);

  const groups = useMemo(() => {
    const q = text.trim().toLowerCase();
    const map = new Map<string, { area: IssueArea; items: { issue: Issue; area: IssueArea }[] }>();
    for (const issue of issues) {
      if (level && issue.severity !== level) continue;
      if (q && !`${issue.where} ${issue.message} ${issue.loc?.file ?? ''}`.toLowerCase().includes(q)) continue;
      const area = issueArea(issue, values);
      const g = map.get(area.key) ?? { area, items: [] };
      g.items.push({ issue, area });
      map.set(area.key, g);
    }
    return [...map.values()].sort(
      (a, b) => rank(a.area.key) - rank(b.area.key) || a.area.label.localeCompare(b.area.label),
    );
  }, [issues, values, level, text]);

  return (
    <div className="mx-auto flex h-full min-h-0 max-w-4xl flex-col px-6 pt-6">
      <header className="shrink-0">
        <div className="mb-1 flex items-center gap-3">
          <h1 className="text-xl font-semibold">检查</h1>
          <Badge variant={errors ? 'destructive' : 'outline'}>{errors} 个错误</Badge>
          <Badge variant="outline">{warnings} 个警告</Badge>
          <span className="flex-1" />
          {errors === 0 && (
            <a href={playHref(dir)} className="text-sm text-primary hover:underline">
              去试玩
            </a>
          )}
        </div>
        <p className="mb-4 text-xs text-muted-foreground">
          每次改动后自动重跑。错误会让试玩出问题或无法开始；警告是可能的疏漏（走不到的剧情图、占位文字等）。检查结果不影响保存。
        </p>

        {issues.length > 0 && (
          <div className="mb-4 grid grid-cols-[10rem_minmax(0,1fr)] gap-2">
            <Choice
              size="sm"
              value={level}
              empty="错误和警告"
              options={[
                { value: 'error', label: '只看错误' },
                { value: 'warning', label: '只看警告' },
              ]}
              onChange={setLevel}
            />
            <Input
              className="h-7"
              placeholder="查找（位置、内容、文件名）"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-px pb-6">
        {issues.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border p-6 text-sm text-muted-foreground">
            <CircleCheck className="size-4 text-primary" />
            没有问题。
          </div>
        ) : (
          <>
            {groups.length === 0 && <p className="text-sm text-muted-foreground">没有符合条件的问题。</p>}
            <div className="flex flex-col gap-4">
              {groups.map((g) => {
                const head = hrefOf(dir, g.area);
                return (
                  <section key={g.area.key} className="rounded-xl ring-1 ring-foreground/10">
                    <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-4 py-2">
                      {head ? (
                        <a href={head} className="text-sm font-medium hover:text-primary hover:underline">
                          {g.area.label}
                        </a>
                      ) : (
                        <span className="text-sm font-medium">{g.area.label}</span>
                      )}
                      <span className="text-xs text-muted-foreground">{g.items.length}</span>
                    </div>
                    <ul className="flex flex-col divide-y">
                      {g.items.map(({ issue, area }, i) => {
                        const href = hrefOf(dir, area);
                        const body = (
                          <>
                            <span className="text-foreground">{issue.message}</span>
                            <span className="block text-xs text-muted-foreground">
                              {issue.where}
                              {issue.loc && ` · ${issue.loc.file}${issue.loc.line ? `:${issue.loc.line}` : ''}`}
                            </span>
                          </>
                        );
                        return (
                          <li key={i} className="flex items-baseline gap-2 px-4 py-2 text-sm">
                            <Severity level={issue.severity} />
                            {href ? (
                              <a
                                href={href}
                                className="min-w-0 flex-1 no-underline hover:[&>span:first-child]:text-primary"
                              >
                                {body}
                              </a>
                            ) : (
                              <span className="min-w-0 flex-1">{body}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          </>
        )}
        {hints.length > 0 && (
          <section className="mt-6 rounded-xl ring-1 ring-foreground/10">
            <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-4 py-2">
              <span className="text-sm font-medium">内容提示</span>
              <span className="text-xs text-muted-foreground">{hints.length} 条 · 只是建议，不算错误或警告</span>
            </div>
            <ul className="flex flex-col divide-y">
              {hints.map((h, i) => (
                <li key={i} className="px-4 py-2 text-sm">
                  <a href={flowHref(dir, h.flowId)} className="no-underline hover:[&>span:first-child]:text-primary">
                    <span className="text-foreground">{h.message}</span>
                    <span className="block text-xs text-muted-foreground">{names.flow(h.flowId)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
