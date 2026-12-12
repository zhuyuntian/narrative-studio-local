/**
 * 事件的读法：按日历的"每段安排"和事件池的分类排名，推断每个事件的触发方式，生成一句完整说明。
 * 只读现有字段，不新增格式（EDITOR_PLAN 第 10 节，决策 #30）：
 *   固定剧情：排在日程前面的分组里，只在某一天、没有条件
 *   条件剧情：排在日程前面的分组里，其余情况
 *   兜底：排在日程后面的分组里
 *   活动后续：某个日程活动的"做完后接着播放"里有它
 *   自定义：分类没有登记，或分组不在日历的安排里
 *   不自动出现：没有触发，也没有活动带出（只能被跳转或调用）
 */
import { asList, asRecord, asText } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { conditionText, isGroup, parseCondition, rowText, type Row } from './condition.ts';
import type { Names } from './names.ts';
import { configPath, flowRefs, type Raw } from './project.ts';

export type EventMode = 'fixed' | 'conditional' | 'follow' | 'fallback' | 'custom' | 'manual';

export const MODE_NAMES: Record<EventMode, string> = {
  fixed: '固定剧情',
  conditional: '条件剧情',
  follow: '活动后续',
  fallback: '兜底',
  custom: '自定义',
  manual: '不自动出现',
};

export const MODE_HINTS: Record<EventMode, string> = {
  fixed: '某天某个时段必定发生',
  conditional: '条件满足后，在这个时段优先出现',
  follow: '玩家选了某个日程活动后接着播',
  fallback: '这个时段没有别的内容时播',
  custom: '设置套不进上面几种，字段照常可改',
  manual: '只能被别的剧情图跳转或调用',
};

interface Kind {
  id: string;
  rank: number;
  group: string;
  label: string;
}

export interface Schedule {
  /** 日历的每段安排，events 为分组 */
  plan: ({ events: string } | { schedule: true })[];
  /** 排在日程前面的分组 */
  early: string[];
  /** 排在日程后面的分组 */
  late: string[];
  kinds: Kind[];
  /** 剧情图 → 带出它的活动名 */
  followers: Map<string, string[]>;
  activities: { id: string; name: string; follow: string[] }[];
  endDay: number | null;
}

const configOf = (values: DocValues, id: string) => asRecord(values[configPath(values, id)]);

export function scheduleOf(values: DocValues, names: Names): Schedule {
  const calendar = configOf(values, 'calendar');
  type PlanItem = { events: string } | { schedule: true };
  const plan = asList(calendar.plan).flatMap((p): PlanItem[] => {
    const r = asRecord(p);
    if (typeof r.events === 'string') return [{ events: r.events }];
    if (r.schedule === true) return [{ schedule: true }];
    return [];
  });
  const at = plan.findIndex((p) => 'schedule' in p);
  const groupsIn = (list: typeof plan) => list.flatMap((p) => ('events' in p ? [p.events] : []));
  const early = groupsIn(at < 0 ? plan : plan.slice(0, at));
  const late = at < 0 ? [] : groupsIn(plan.slice(at + 1));
  const kinds = Object.entries(asRecord(configOf(values, 'pool').kinds))
    .map(([id, v]) => {
      const r = asRecord(v);
      return { id, rank: typeof r.rank === 'number' ? r.rank : 0, group: asText(r.group), label: names.kind(id) };
    })
    .sort((a, b) => b.rank - a.rank);
  const activities = asList(calendar.activities).map((a) => {
    const r = asRecord(a);
    return { id: asText(r.id), name: asText(r.name) || asText(r.id), follow: asList(r.follow).map(asText) };
  });
  const followers = new Map<string, string[]>();
  for (const a of activities) for (const f of a.follow) followers.set(f, [...(followers.get(f) ?? []), a.name]);
  const endDay = typeof calendar.endDay === 'number' ? calendar.endDay : null;
  return { plan, early, late, kinds, followers, activities, endDay };
}

export interface EventInfo {
  mode: EventMode;
  kind?: Kind;
  /** 在同一分组里排第几档（1 最高）和一共几档 */
  tier?: { at: number; of: number };
  trigger: Raw | null;
  slots: string[];
  from?: number;
  to?: number;
  when: string;
  repeat: unknown;
  weight: number;
  followedBy: string[];
}

const optNum = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

export function eventInfo(flow: Raw, id: string, s: Schedule): EventInfo {
  const pool = asRecord(asRecord(flow.ext).pool);
  const trigger = pool.trigger === undefined ? null : asRecord(pool.trigger);
  const days = asRecord(trigger?.days);
  const from = optNum(days.from);
  const to = optNum(days.to);
  const when = asText(trigger?.when).trim();
  const kind = s.kinds.find((k) => k.id === asText(flow.kind));
  const followedBy = s.followers.get(id) ?? [];
  const sameGroup = kind ? [...new Set(s.kinds.filter((k) => k.group === kind.group).map((k) => k.rank))] : [];
  const tier = kind ? { at: sameGroup.indexOf(kind.rank) + 1, of: sameGroup.length } : undefined;

  let mode: EventMode;
  if (followedBy.length) mode = 'follow';
  else if (!trigger) mode = 'manual';
  else if (!kind || (!s.early.includes(kind.group) && !s.late.includes(kind.group))) mode = 'custom';
  else if (s.late.includes(kind.group) && !s.early.includes(kind.group)) mode = 'fallback';
  else if (from !== undefined && from === to && (!when || when === 'true')) mode = 'fixed';
  else mode = 'conditional';

  return {
    mode,
    ...(kind ? { kind } : {}),
    ...(tier ? { tier } : {}),
    trigger,
    slots: asList(trigger?.slots).map(asText),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    when,
    repeat: pool.repeat,
    weight: optNum(pool.weight) ?? 1,
    followedBy,
  };
}

export function daysText(from: number | undefined, to: number | undefined): string {
  if (from !== undefined && to !== undefined) return from === to ? `第 ${from} 天` : `第 ${from}–${to} 天`;
  if (from !== undefined) return `第 ${from} 天起`;
  if (to !== undefined) return `第 ${to} 天及以前`;
  return '每天';
}

export function repeatText(v: unknown): string {
  if (v === undefined || v === 'once') return '只出现一次';
  if (v === 'always') return '可以反复出现';
  const r = asRecord(v);
  const parts = [
    typeof r.cooldownDays === 'number' && r.cooldownDays > 0 ? `出现后隔 ${r.cooldownDays} 天才会再来` : '可以再来',
    typeof r.max === 'number' ? `最多 ${r.max} 次` : '',
  ].filter(Boolean);
  return parts.join('，');
}

/** "第 6 天起的傍晚" */
export function whenText(info: EventInfo, names: Names): string {
  const slots = info.slots.map(names.slot).join('、') || '（没选时段）';
  return `${daysText(info.from, info.to)}的${slots}`;
}

/** 一句话说明这个事件什么时候出现 */
export function eventSummary(info: EventInfo, names: Names, owner?: string): string {
  const cond = info.when && info.when !== 'true' ? conditionText(info.when, names, owner) : null;
  const condPart = cond ? `，${cond}时` : '';
  const yieldPart = info.tier && info.tier.at > 1 ? `；同一时段有优先级更高的剧情时让给它` : '';
  switch (info.mode) {
    case 'manual':
      return '不会自己出现，只能被别的剧情图跳转或调用。';
    case 'fixed':
      return `${whenText(info, names)}必定发生${info.kind ? `（${info.kind.label}）` : ''}。`;
    case 'conditional':
      return `${whenText(info, names)}${condPart}出现，${repeatText(info.repeat)}${yieldPart}。`;
    case 'fallback':
      return `${whenText(info, names)}没有别的剧情时可能出现${condPart ? condPart.replace(/时$/, '才行') : ''}，${repeatText(info.repeat)}。`;
    case 'follow': {
      const acts = info.followedBy.map((a) => `「${a}」`).join('、');
      const self = info.trigger && info.slots.length ? `；也会在${whenText(info, names)}自己出现` : '';
      return `玩家做${acts}后可能接着播${condPart ? condPart.replace(/时$/, '才行') : ''}，${repeatText(info.repeat)}${self}。`;
    }
    case 'custom':
      return info.kind
        ? `分类「${info.kind.label}」所在的分组没有排进日历的每段安排，不会被挑中。`
        : `分类没有在事件池设置里登记，不会被挑中。`;
  }
}

/** 列表上方的一句话：每个时段怎么挑内容 */
export function planText(s: Schedule): string {
  if (!s.plan.length) return '';
  const groupText = (g: string) => {
    const kinds = s.kinds.filter((k) => k.group === g);
    return kinds.length ? kinds.map((k) => `「${k.label}」`).join(' > ') : `分组 ${g}`;
  };
  const steps = s.plan.map((p) =>
    'events' in p ? `从 ${groupText(p.events)} 里挑一个能出现的事件` : '让玩家安排日程（做完活动可能接着播活动后续）',
  );
  return `每个时段：${steps.join('；没有的话，')}。挑事件时只看优先级最高的一档，同一档按权重抽签。`;
}

export interface EventHint {
  flowId: string;
  message: string;
}

/**
 * 内容提示（只提示，不自动改，也不算进检查的错误和警告）：
 * 已设"只出现一次"又在条件里写了"没看过自己"；天数写在条件里而"天数"字段空着。
 */
export function eventHints(values: DocValues, names: Names): EventHint[] {
  const out: EventHint[] = [];
  for (const f of flowRefs(values)) {
    const pool = asRecord(asRecord(f.flow.ext).pool);
    if (pool.trigger === undefined || !f.id) continue;
    const trigger = asRecord(pool.trigger);
    const group = parseCondition(asText(trigger.when), names);
    if (!group?.all) continue;
    const rows = group.items.filter((i): i is Row => !isGroup(i));
    const once = pool.repeat === undefined || pool.repeat === 'once';
    if (once && rows.some((r) => r.t === 'seen' && r.flow === f.id && !r.seen)) {
      out.push({
        flowId: f.id,
        message: `已设"只出现一次"，条件里的"没看过《${names.flow(f.id)}》"是多余的，可以删掉。`,
      });
    }
    const days = asRecord(trigger.days);
    const dayRows = rows.filter((r): r is Extract<Row, { t: 'day' }> => r.t === 'day');
    if (dayRows.length && days.from === undefined && days.to === undefined) {
      const text = dayRows.map((r) => rowText(r, names)).join('、');
      out.push({
        flowId: f.id,
        message: `天数写在条件里（${text}），"天数"一栏空着；挪到"天数"里更直观。`,
      });
    }
  }
  return out;
}
