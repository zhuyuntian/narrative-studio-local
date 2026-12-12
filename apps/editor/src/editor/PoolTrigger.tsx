/**
 * 事件触发，按方式填写（EDITOR_PLAN 第 10 节）：先选固定剧情 / 条件剧情 / 活动后续 / 兜底，
 * 表单只露出这种方式要填的几项，顶上是自动生成的一句完整说明。全部字段仍可在"全部字段"里改。
 * 方式由现有字段推断（model/events.ts），切换方式只是改这些字段。
 */
import { useMemo, useState } from 'react';
import { asList, asRecord, asText, type ModuleDef } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import {
  eventHints,
  eventInfo,
  eventSummary,
  MODE_HINTS,
  MODE_NAMES,
  scheduleOf,
  type EventMode,
} from '../model/events.ts';
import { isGroup, parseCondition, type Row } from '../model/condition.ts';
import { namesOf } from '../model/names.ts';
import { setIn } from '../model/paths.ts';
import { configPath, type FlowRef, type Raw } from '../model/project.ts';
import type { ReactNode } from 'react';
import { Choice } from '../ui/parts.tsx';
import { editFlow, useProject } from './context.ts';
import { ControlInput } from './fields/FieldEditor.tsx';
import { SentenceCondition } from './fields/SentenceCondition.tsx';

const PICKABLE: EventMode[] = ['fixed', 'conditional', 'follow', 'fallback'];

export function PoolTrigger({ def, flowRef }: { def: ModuleDef; flowRef: FlowRef }) {
  const { store, values } = useProject();
  const { id, flow } = flowRef;
  const names = useMemo(() => namesOf(values), [values]);
  const schedule = useMemo(() => scheduleOf(values, names), [values, names]);
  const info = eventInfo(flow, id, schedule);
  const hints = useMemo(() => eventHints(values, names).filter((h) => h.flowId === id), [values, names, id]);
  const [chosen, setChosen] = useState<{ flow: string; mode: EventMode } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const mode = chosen?.flow === id ? chosen.mode : info.mode;
  const owner = asText(flow.owner) || undefined;
  const pool = asRecord(asRecord(flow.ext).pool);
  const trigger = asRecord(pool.trigger);

  const editPool = (label: string, change: (p: Raw, f: Raw) => { pool: Raw; kind?: string }) =>
    editFlow(
      store,
      id,
      label,
      (f) => {
        const out = change(asRecord(asRecord(f.ext).pool), f);
        let next = setIn(f, ['ext', 'pool'], out.pool) as Raw;
        if (out.kind !== undefined && out.kind !== f.kind) next = { ...next, kind: out.kind };
        return next;
      },
      `${id}/ext/pool`,
    );
  const setTrigger = (path: string[], v: unknown, label = '修改事件触发') =>
    editPool(label, (p) => ({ pool: setIn(p, ['trigger', ...path], v) as Raw }));
  const setPool = (key: string, v: unknown, label = '修改事件触发') =>
    editPool(label, (p) => ({ pool: setIn(p, [key], v) as Raw }));

  const earlyKinds = schedule.kinds.filter((k) => schedule.early.includes(k.group));
  const lateKinds = schedule.kinds.filter((k) => schedule.late.includes(k.group));
  const kindsFor = (m: EventMode) =>
    m === 'fallback' ? lateKinds : m === 'fixed' || m === 'conditional' ? earlyKinds : schedule.kinds;

  const calendarPath = configPath(values, 'calendar');
  const setFollow = (activityId: string, on: boolean) => {
    const cal = asRecord(values[calendarPath]);
    const activities = asList(cal.activities).map((a) => {
      const r = asRecord(a);
      if (asText(r.id) !== activityId) return a;
      const follow = asList(r.follow)
        .map(asText)
        .filter((f) => f !== id);
      return { ...r, follow: on ? [...follow, id] : follow };
    });
    store.apply(on ? '设为活动后续' : '取消活动后续', { [calendarPath]: { ...cal, activities } });
  };
  const detachFollow = () => {
    if (!info.followedBy.length) return;
    const cal = asRecord(values[calendarPath]);
    const activities = asList(cal.activities).map((a) => {
      const r = asRecord(a);
      const follow = asList(r.follow).map(asText);
      return follow.includes(id) ? { ...r, follow: follow.filter((f) => f !== id) } : a;
    });
    store.apply('取消活动后续', { [calendarPath]: { ...cal, activities } });
  };

  const switchTo = (m: EventMode) => {
    setChosen({ flow: id, mode: m });
    if (m === info.mode) return;
    if (info.mode === 'follow') detachFollow();
    const allowed = kindsFor(m);
    editPool(`改为${MODE_NAMES[m]}`, (p, f) => {
      const t = asRecord(p.trigger);
      const slots = asList(t.slots).length ? t.slots : names.slots.slice(0, 1);
      const days = asRecord(t.days);
      let next: Raw = { ...p, trigger: { ...t, slots } };
      if (m === 'fixed') {
        // 天数写在条件里（从第 N 天起）时用那一天
        const fromWhen = parseCondition(asText(t.when), names)?.items.find(
          (i): i is Extract<Row, { t: 'day' }> => !isGroup(i) && i.t === 'day' && i.op !== '<=',
        );
        const d = typeof days.from === 'number' ? days.from : (fromWhen?.value ?? 1);
        const rest: Raw = { ...asRecord(next.trigger), days: { from: d, to: d } };
        delete rest.when;
        next = { ...next, trigger: rest };
        delete next.repeat;
      }
      if (m === 'conditional' && typeof days.from === 'number' && days.from === days.to) {
        next = setIn(next, ['trigger', 'days', 'to'], undefined) as Raw;
      }
      const kind = allowed.some((k) => k.id === f.kind) ? undefined : allowed[0]?.id;
      return { pool: next, ...(kind ? { kind } : {}) };
    });
  };

  const days = asRecord(trigger.days);
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const kindChoice = (m: EventMode) => {
    const allowed = kindsFor(m);
    if (!allowed.length) return null;
    return (
      <Block label="优先级" hint="同一时段只在优先级最高的一档里挑">
        <Choice
          value={asText(flow.kind)}
          options={allowed.map((k) => ({ value: k.id, label: k.label }))}
          onChange={(v) => editFlow(store, id, '修改优先级', (f) => ({ ...f, kind: v }))}
        />
      </Block>
    );
  };
  const slotsField = (label: string) => (
    <Block label={label}>
      <div className="flex flex-wrap gap-1">
        {names.slots.map((s) => {
          const on = info.slots.includes(s);
          return (
            <Button
              key={s}
              size="xs"
              variant={on ? 'default' : 'outline'}
              onClick={() => {
                const next = on
                  ? info.slots.filter((x) => x !== s)
                  : names.slots.filter((x) => x === s || info.slots.includes(x));
                if (next.length) setTrigger(['slots'], next);
              }}
            >
              {names.slot(s)}
            </Button>
          );
        })}
      </div>
    </Block>
  );
  const rangeField = (
    <Block label="天数" hint={schedule.endDay ? `日历一共 ${schedule.endDay} 天` : undefined}>
      <div className="flex items-center gap-1.5 text-sm">
        从第
        <Input
          type="number"
          min={1}
          className="h-7 w-16 px-1.5"
          placeholder="1"
          value={num(days.from) ?? ''}
          onChange={(e) => setTrigger(['days', 'from'], e.target.value === '' ? undefined : Number(e.target.value))}
        />
        天到第
        <Input
          type="number"
          min={1}
          className="h-7 w-16 px-1.5"
          placeholder="不限"
          value={num(days.to) ?? ''}
          onChange={(e) => setTrigger(['days', 'to'], e.target.value === '' ? undefined : Number(e.target.value))}
        />
        天
      </div>
    </Block>
  );
  const conditionField = (label: string) => (
    <Block label={label}>
      <SentenceCondition
        value={asText(trigger.when) === 'true' ? '' : asText(trigger.when)}
        flowId={id}
        onChange={(v) => setTrigger(['when'], v || undefined)}
      />
    </Block>
  );
  const repeat = pool.repeat;
  const repeatKind = repeat === 'always' ? 'always' : typeof repeat === 'object' && repeat ? 'cooldown' : 'once';
  const repeatField = (
    <Block label="出现几次">
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="w-36">
          <Choice
            size="sm"
            value={repeatKind}
            options={[
              { value: 'once', label: '只出现一次' },
              { value: 'cooldown', label: '隔几天可以再来' },
              { value: 'always', label: '可以反复出现' },
            ]}
            onChange={(v) =>
              setPool('repeat', v === 'once' ? undefined : v === 'always' ? 'always' : { cooldownDays: 1 })
            }
          />
        </span>
        {repeatKind === 'cooldown' && (
          <>
            隔
            <Input
              type="number"
              min={0}
              className="h-7 w-14 px-1.5"
              value={num(asRecord(repeat).cooldownDays) ?? 0}
              onChange={(e) => setPool('repeat', { ...asRecord(repeat), cooldownDays: Number(e.target.value) || 0 })}
            />
            天，最多
            <Input
              type="number"
              min={1}
              className="h-7 w-14 px-1.5"
              placeholder="不限"
              value={num(asRecord(repeat).max) ?? ''}
              onChange={(e) =>
                setPool('repeat', {
                  ...asRecord(repeat),
                  max: e.target.value === '' ? undefined : Number(e.target.value),
                })
              }
            />
            次
          </>
        )}
      </div>
    </Block>
  );
  const weightField = (
    <Block label="抽中机会（权重）" hint="同一档里有几个事件都能出现时，按权重抽签；默认 1">
      <Input
        type="number"
        min={0}
        step={0.5}
        className="h-7 w-20 px-1.5"
        value={num(pool.weight) ?? ''}
        placeholder="1"
        onChange={(e) => setPool('weight', e.target.value === '' ? undefined : Number(e.target.value))}
      />
    </Block>
  );

  let form;
  switch (mode) {
    case 'fixed':
      form = (
        <>
          <Block label="哪一天">
            <div className="flex items-center gap-1.5 text-sm">
              第
              <Input
                type="number"
                min={1}
                className="h-7 w-16 px-1.5"
                value={num(days.from) ?? ''}
                onChange={(e) => {
                  const d = e.target.value === '' ? undefined : Number(e.target.value);
                  setTrigger(['days'], d === undefined ? undefined : { from: d, to: d });
                }}
              />
              天
            </div>
          </Block>
          {slotsField('哪个时段')}
          {kindChoice('fixed')}
        </>
      );
      break;
    case 'conditional':
      form = (
        <>
          {conditionField('满足什么条件')}
          {slotsField('在哪些时段')}
          {rangeField}
          {repeatField}
          {kindChoice('conditional')}
          {weightField}
        </>
      );
      break;
    case 'fallback':
      form = (
        <>
          {slotsField('在哪些时段')}
          {rangeField}
          {conditionField('还要满足的条件（可不填）')}
          {repeatField}
          {kindChoice('fallback')}
          {weightField}
        </>
      );
      break;
    case 'follow':
      form = (
        <>
          <Block label="由哪些活动带出" hint="玩家做完勾选的活动后，可能接着播这张剧情图">
            <div className="flex flex-col gap-1">
              {schedule.activities.length ? (
                schedule.activities.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={a.follow.includes(id)} onCheckedChange={(on) => setFollow(a.id, on)} />
                    {a.name}
                  </label>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">还没有日程活动：在设置页的日历里添加。</p>
              )}
            </div>
          </Block>
          {conditionField('还要满足的条件（可不填）')}
          {rangeField}
          {repeatField}
          {slotsField('也会在这些时段自己出现')}
          {kindChoice('follow')}
        </>
      );
      break;
    default:
      form = null;
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="pool-summary">{eventSummary(info, names, owner)}</p>
      {hints.map((h, i) => (
        <p key={i} className="text-xs text-amber-700 dark:text-amber-400">
          提示：{h.message}
        </p>
      ))}
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="触发方式">
        {PICKABLE.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            title={MODE_HINTS[m]}
            className={cn('mode-chip', mode === m && 'on')}
            onClick={() => switchTo(m)}
          >
            {MODE_NAMES[m]}
          </button>
        ))}
        {(mode === 'custom' || mode === 'manual') && (
          <span className={cn('mode-chip on')} title={MODE_HINTS[mode]}>
            {MODE_NAMES[mode]}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{MODE_HINTS[mode]}</p>
      {form}
      <button
        type="button"
        className="self-start text-xs text-primary hover:underline"
        onClick={() => setShowAll((v) => !v)}
      >
        {showAll ? '收起全部字段' : '全部字段'}
      </button>
      {showAll && def.editor?.flow && (
        <ControlInput
          control={def.editor.flow.control}
          value={asRecord(flow.ext).pool}
          flowId={id}
          onChange={(v) => editFlow(store, id, '修改事件触发', (f) => setIn(f, ['ext', 'pool'], v) as Raw)}
        />
      )}
    </div>
  );
}

/** 一组控件和标题（不用 <label>：里面有好几个按钮，点标题不该按下第一个） */
function Block({ label, hint, children }: { label: ReactNode; hint?: ReactNode | undefined; children: ReactNode }) {
  return (
    <div className="mb-2 flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}
