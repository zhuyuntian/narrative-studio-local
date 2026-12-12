/**
 * 事件工程的章节地图（EDITOR_PLAN 第 10.2 节，决策 #38）：剧情图之间没有跳转，靠条件出现。
 * 每张剧情图放在它最早能出现的那一天（读"天数"字段和条件里的 day >= N），不限天数的放最左；
 * 按先后关系连虚线：看过后（B 的条件要求看过 A）、开关（A 里打开的开关是 B 的条件要求的）、
 * 活动后续（日程活动 → 它带出的事件）。只读，不改格式。
 */
import { asRecord, asText, parseExpr, type ExprNode } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { eventInfo, type Schedule } from './events.ts';
import { flowLabel, flowRefs } from './project.ts';

export interface EventCard {
  id: string;
  title: string;
  kind: string;
  /** 最早能出现的那一天；不限天数为 null */
  day: number | null;
  /** 兜底、填充：放最下面一行 */
  fallback: boolean;
}

export type RelationKind = 'seen' | 'flag' | 'follow';

export interface Relation {
  /** 剧情图 id；活动后续时是活动 id */
  from: string;
  to: string;
  kind: RelationKind;
  label: string;
}

export interface EventMap {
  cards: EventCard[];
  relations: Relation[];
  /** 带出了事件的日程活动 */
  activities: { id: string; name: string }[];
}

const tryParse = (src: string): ExprNode | null => {
  if (!src.trim()) return null;
  try {
    return parseExpr(src);
  } catch {
    return null;
  }
};

const isDay = (n: ExprNode) => n.k === 'var' && n.path.length === 1 && n.path[0] === 'day';

/** 天数范围：null 表示这一头不限 */
export interface DayRange {
  from: number | null;
  to: number | null;
}

const tighter = (a: number | null, b: number | null, pick: (x: number, y: number) => number) =>
  a === null ? b : b === null ? a : pick(a, b);

/** 只看用"并且"连起来的最外层：day >= N、day > N、day <= N、day < N、day == N（也认 N <= day 这种写法） */
function dayBounds(n: ExprNode): DayRange {
  const none = { from: null, to: null };
  if (n.k !== 'bin') return none;
  if (n.op === '&&') {
    const l = dayBounds(n.l);
    const r = dayBounds(n.r);
    return { from: tighter(l.from, r.from, Math.max), to: tighter(l.to, r.to, Math.min) };
  }
  const flip: Record<string, string> = { '>=': '<=', '<=': '>=', '>': '<', '<': '>', '==': '==' };
  let op: string = n.op;
  let num: ExprNode = n.r;
  if (isDay(n.r) && n.l.k === 'num') {
    op = flip[n.op] ?? '';
    num = n.l;
  } else if (!isDay(n.l)) return none;
  if (num.k !== 'num') return none;
  const v = num.v;
  if (op === '==') return { from: v, to: v };
  if (op === '>=') return { from: v, to: null };
  if (op === '>') return { from: Math.floor(v) + 1, to: null };
  if (op === '<=') return { from: null, to: v };
  if (op === '<') return { from: null, to: Math.ceil(v) - 1 };
  return none;
}

/** 能出现的天数范围：天数字段和条件里的上下限取交集 */
export function dayRange(from: number | undefined, to: number | undefined, when: string): DayRange {
  const ast = tryParse(when);
  const b = ast ? dayBounds(ast) : { from: null, to: null };
  return { from: tighter(from ?? null, b.from, Math.max), to: tighter(to ?? null, b.to, Math.min) };
}

/** 最早能出现的那一天：天数字段的起始和条件里的下限取大的；都没有为 null */
export function earliestDay(from: number | undefined, when: string): number | null {
  return dayRange(from, undefined, when).from;
}

const strArg = (n: ExprNode): string | null => (n.k === 'call' && n.args[0]?.k === 'str' ? n.args[0].v : null);

/** 读到的开关名：flag('x') → x，lin.flag('x') → lin.x */
const flagName = (n: ExprNode): string | null => {
  if (n.k !== 'call') return null;
  const arg = strArg(n);
  if (arg === null) return null;
  if (n.path.length === 1 && n.path[0] === 'flag') return arg;
  if (n.path.length === 2 && n.path[1] === 'flag') return `${n.path[0]}.${arg}`;
  return null;
};
const seenName = (n: ExprNode): string | null =>
  n.k === 'call' && n.path.length === 1 && n.path[0] === 'seen' ? strArg(n) : null;

/** 和"没有"比较（false、0、空字符串） */
const isNothing = (n: ExprNode) =>
  (n.k === 'bool' && !n.v) || (n.k === 'num' && n.v === 0) || (n.k === 'str' && n.v === '');

/**
 * 条件"要求"的开关和看过的剧情：只收用"并且"连起来、肯定的读法——开关打开 / 等于某个值，看过至少一次；
 * "或者"里的只是几条路之一，"没打开""没看过"也不算先后关系。
 */
export function requirements(when: string): { flags: string[]; seen: string[] } {
  const flags: string[] = [];
  const seen: string[] = [];
  const add = (n: ExprNode) => {
    const f = flagName(n);
    if (f) flags.push(f);
    const s = seenName(n);
    if (s) seen.push(s);
  };
  const walk = (n: ExprNode, positive: boolean): void => {
    switch (n.k) {
      case 'not':
        walk(n.e, !positive);
        return;
      case 'call':
        if (positive) add(n);
        return;
      case 'bin': {
        if (n.op === '||') return;
        if (n.op === '&&') {
          // 取反后的"并且"等于"或者"，也不算要求
          if (!positive) return;
          walk(n.l, positive);
          walk(n.r, positive);
          return;
        }
        const [call, other, op] =
          n.l.k === 'call' ? [n.l, n.r, n.op] : n.r.k === 'call' ? [n.r, n.l, mirror(n.op)] : [null, null, n.op];
        if (!call || !other || !positive) return;
        if (seenName(call)) {
          const v = other.k === 'num' ? other.v : null;
          if (v === null) return;
          const yes = (op === '>=' && v >= 1) || (op === '>' && v >= 0) || (op === '==' && v >= 1) || (op === '!=' && v === 0);
          if (yes) add(call);
          return;
        }
        if (flagName(call)) {
          const yes = (op === '==' && !isNothing(other)) || (op === '!=' && isNothing(other));
          if (yes) add(call);
        }
        return;
      }
      default:
        return;
    }
  };
  const ast = tryParse(when);
  if (ast) walk(ast, true);
  return { flags: [...new Set(flags)], seen: [...new Set(seen)] };
}

const mirror = (op: string): string => ({ '>=': '<=', '<=': '>=', '>': '<', '<': '>' })[op] ?? op;

/** 剧情图里打开的开关（任何位置的 flag 效果，值为 false 的不算） */
export function flagsSet(nodes: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const r = v as Record<string, unknown>;
      const flag = r.flag;
      if (flag && typeof flag === 'object' && !Array.isArray(flag)) {
        const f = flag as Record<string, unknown>;
        if (typeof f.name === 'string' && f.value !== false) out.add(f.name);
      }
      Object.values(r).forEach(walk);
    }
  };
  walk(nodes);
  return [...out];
}

export function eventMap(values: DocValues, schedule: Schedule): EventMap {
  const flows = flowRefs(values).filter((f) => f.id);
  const ids = new Set(flows.map((f) => f.id));
  const cards: EventCard[] = flows.map((f) => {
    const info = eventInfo(f.flow, f.id, schedule);
    return {
      id: f.id,
      title: flowLabel(f.flow, f.id),
      kind: asText(f.flow.kind),
      day: info.trigger ? earliestDay(info.from, info.when) : null,
      fallback: info.mode === 'fallback',
    };
  });

  const relations: Relation[] = [];
  const keys = new Set<string>();
  const push = (r: Relation) => {
    const key = `${r.kind}:${r.from}>${r.to}:${r.label}`;
    if (r.from === r.to || keys.has(key)) return;
    keys.add(key);
    relations.push(r);
  };
  const setters = new Map<string, string[]>();
  for (const f of flows)
    for (const name of flagsSet(f.flow.nodes)) setters.set(name, [...(setters.get(name) ?? []), f.id]);

  for (const f of flows) {
    const trigger = asRecord(asRecord(f.flow.ext).pool).trigger;
    if (trigger === undefined) continue;
    const req = requirements(asText(asRecord(trigger).when));
    for (const s of req.seen) if (ids.has(s)) push({ from: s, to: f.id, kind: 'seen', label: '看过后' });
    for (const name of req.flags)
      for (const from of setters.get(name) ?? []) push({ from, to: f.id, kind: 'flag', label: `开关 ${name}` });
  }

  const activities: { id: string; name: string }[] = [];
  for (const a of schedule.activities) {
    const targets = a.follow.filter((id) => ids.has(id));
    if (!targets.length) continue;
    activities.push({ id: a.id, name: a.name });
    for (const to of targets) push({ from: a.id, to, kind: 'follow', label: '活动后续' });
  }
  return { cards, relations, activities };
}

/** 地图上一列的标题 */
export const dayLabel = (day: number | null): string => (day === null ? '不限天数' : `第 ${day} 天`);


/** 一个框（一章，或不分章时整张图）里摆好的位置 */
export interface EventFrame {
  /** 章 id；不分章时为空，未分章那一框为 null */
  chapterId: string | null;
  cols: number;
  rows: number;
  /** 每一列的标题 */
  columns: string[];
  cards: { id: string; col: number; row: number }[];
  /** 这一框里画出的日程活动（活动后续的起点），放在最左一列 */
  activities: { id: string; col: number; row: number }[];
}

/**
 * 按天摆放：每个框里按出现过的天分列（不限天数在最左，前面再加一列日程活动），
 * 列里按给定顺序往下排，兜底和填充放在所有普通剧情下面。
 */
export function layoutEvents(map: EventMap, groups: { chapterId: string | null; ids: readonly string[] }[]): EventFrame[] {
  const byId = new Map(map.cards.map((c) => [c.id, c]));
  const follows = map.relations.filter((r) => r.kind === 'follow');
  return groups.map(({ chapterId, ids }) => {
    const cards = ids.flatMap((id) => byId.get(id) ?? []);
    const mine = new Set(cards.map((c) => c.id));
    const acts = map.activities.filter((a) => follows.some((r) => r.from === a.id && mine.has(r.to)));
    const days = [...new Set(cards.map((c) => c.day))].sort((a, b) => (a ?? -Infinity) - (b ?? -Infinity));
    const offset = acts.length ? 1 : 0;
    const colOf = (d: number | null) => offset + days.indexOf(d);
    const filled = new Map<number, number>();
    const placed: { id: string; col: number; row: number }[] = [];
    for (const c of cards.filter((x) => !x.fallback)) {
      const col = colOf(c.day);
      const row = filled.get(col) ?? 0;
      filled.set(col, row + 1);
      placed.push({ id: c.id, col, row });
    }
    const band = Math.max(acts.length, 0, ...filled.values());
    const low = new Map<number, number>();
    for (const c of cards.filter((x) => x.fallback)) {
      const col = colOf(c.day);
      const row = low.get(col) ?? 0;
      low.set(col, row + 1);
      placed.push({ id: c.id, col, row: band + row });
    }
    const rows = Math.max(1, band + Math.max(0, ...low.values()));
    return {
      chapterId,
      cols: Math.max(1, offset + days.length),
      rows,
      columns: [...(offset ? ['日程活动'] : []), ...days.map(dayLabel)],
      cards: placed,
      activities: acts.map((a, i) => ({ id: a.id, col: 0, row: i })),
    };
  });
}
