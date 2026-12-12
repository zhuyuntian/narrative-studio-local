/**
 * 事件列表（启用事件池时）：按时段、天数、角色、分类筛选，点标题打开剧情图。
 * 每个事件显示触发方式、优先级和一句完整说明（见 model/events.ts）；上方说明每个时段怎么挑内容。
 */
import { useMemo, useState } from 'react';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@studio/ui/components/table';
import { eventInfo, eventSummary, MODE_HINTS, MODE_NAMES, planText, scheduleOf } from '../model/events.ts';
import { namesOf } from '../model/names.ts';
import { eventRows, filterEvents, type EventFilter } from '../model/overview.ts';
import { characters, findFlow, hasTitle } from '../model/project.ts';
import { flowHref } from '../route.ts';
import { Choice } from '../ui/parts.tsx';
import { useProject } from './context.ts';

export function EventList() {
  const { values, dir } = useProject();
  const [filter, setFilter] = useState<EventFilter>({});
  const rows = useMemo(() => eventRows(values), [values]);
  const names = useMemo(() => namesOf(values), [values]);
  const schedule = useMemo(() => scheduleOf(values, names), [values, names]);
  const shown = filterEvents(rows, filter);
  const people = characters(values);
  const name = names.character;
  const slots = names.slots;
  const plan = planText(schedule);
  const kinds = [...new Set(rows.map((r) => r.kind))];
  const patch = (p: Partial<Record<keyof EventFilter, string | number | undefined>>) =>
    setFilter((f) => {
      const next: Record<string, unknown> = { ...f, ...p };
      for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === '') delete next[k];
      return next as EventFilter;
    });
  const active = Object.keys(filter).length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 grid shrink-0 grid-cols-2 items-center gap-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <Choice
          size="sm"
          value={filter.slot ?? ''}
          empty="全部时段"
          options={slots.map((s) => ({ value: s, label: names.slot(s) }))}
          onChange={(v) => patch({ slot: v })}
        />
        <Input
          type="number"
          min={1}
          className="h-7"
          placeholder="第几天"
          value={filter.day ?? ''}
          onChange={(e) => patch({ day: e.target.value === '' ? undefined : Number(e.target.value) })}
        />
        <Choice
          size="sm"
          value={filter.owner ?? ''}
          empty="全部角色"
          options={[{ value: 'common', label: '通用' }, ...people.map((c) => ({ value: c.id, label: c.name }))]}
          onChange={(v) => patch({ owner: v })}
        />
        <Choice
          size="sm"
          value={filter.kind ?? ''}
          empty="全部分类"
          options={kinds.map((k) => ({ value: k, label: names.kind(k) }))}
          onChange={(v) => patch({ kind: v })}
        />
        <Button variant="ghost" size="sm" disabled={!active} onClick={() => setFilter({})}>
          清除筛选
        </Button>
      </div>
      {plan && <p className="mb-3 shrink-0 text-xs leading-relaxed text-muted-foreground">{plan}</p>}
      <div className="min-h-0 flex-1 rounded-xl ring-1 ring-foreground/10">
        <Table containerClassName="h-full rounded-xl">
          <TableHeader>
            <TableRow>
              <TableHead>事件</TableHead>
              <TableHead>方式</TableHead>
              <TableHead>优先级</TableHead>
              <TableHead>角色</TableHead>
              <TableHead>什么时候出现</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => {
              const flow = findFlow(values, r.id)?.flow ?? {};
              const info = eventInfo(flow, r.id, schedule);
              return (
                <TableRow key={r.id}>
                  <TableCell className="align-top">
                    <span className="flex items-center gap-2">
                      <a
                        href={flowHref(dir, r.id)}
                        className={cn(
                          'text-primary hover:underline',
                          hasTitle(flow) ? 'font-medium' : 'text-primary/80 italic',
                        )}
                        title={hasTitle(flow) ? undefined : '还没有标题，暂时显示开头一句；打开后在属性面板里补'}
                      >
                        {r.title}
                      </a>
                      {!hasTitle(flow) && <Badge variant="outline">未命名</Badge>}
                      {r.draft && <Badge variant="secondary">草稿</Badge>}
                    </span>
                    <span
                      className="mt-0.5 block font-mono text-[11px] text-muted-foreground"
                      title="标识：程序和存档用的字符串"
                    >
                      {r.id}
                    </span>
                  </TableCell>
                  <TableCell className="align-top whitespace-nowrap" title={MODE_HINTS[info.mode]}>
                    {MODE_NAMES[info.mode]}
                  </TableCell>
                  <TableCell className="align-top whitespace-nowrap">
                    {info.kind ? (
                      <span title={`分类排名 ${info.kind.rank}；同一时段只在最高的一档里挑`}>
                        {info.kind.label}
                        {info.tier && info.tier.of > 1 && (
                          <span className="ms-1 text-xs text-muted-foreground">
                            第 {info.tier.at}/{info.tier.of} 档
                          </span>
                        )}
                      </span>
                    ) : (
                      names.kind(r.kind) || '—'
                    )}
                  </TableCell>
                  <TableCell className="align-top whitespace-nowrap">{name(r.owner)}</TableCell>
                  <TableCell className="min-w-72 align-top text-xs leading-relaxed whitespace-normal">
                    {eventSummary(info, names, r.owner)}
                    {info.weight !== 1 && <span className="ms-1 text-muted-foreground">（权重 {info.weight}）</span>}
                  </TableCell>
                </TableRow>
              );
            })}
            {!shown.length && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                  {rows.length
                    ? '没有符合筛选的事件。'
                    : '还没有事件：在事件池设置里登记分类，再新建这些分类的剧情图。'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
