/**
 * 模块「日历与日程」：按天和时段推进；每个时段按计划尝试剧情或打开日程；一天结束时做结算。
 */
import {
  ContentError,
  EngineError,
  Expr,
  Id,
  NodeRef,
  type ActionOf,
  type Effect,
  type ModuleDef,
  type PendingOf,
  type Run,
  type SchemaKit,
} from '@studio/kernel';
import { z } from 'zod';
import { calendarData } from './data-editors.ts';
import type { PoolService } from './pool.ts';

export interface ActivityView {
  id: string;
  name: string;
  cost: number;
  companion?: string;
}

interface Resume {
  flowId: string;
  nodeId: string;
  origin: string;
}

declare module '@studio/kernel' {
  interface CommandMap {
    dayBegin: { day: number };
    slotBegin: { day: number; slot: string };
    openSchedule: { activities: ActivityView[]; companions: string[] };
  }
  interface PendingMap {
    schedule: { activities: string[]; companions: string[]; resume?: Resume };
  }
  interface ActionMap {
    schedule: { activity: string; companion?: string };
  }
}

export interface Activity {
  id: string;
  name: string;
  slots: string[];
  /** 角色 id，或 any 表示由玩家挑同行人 */
  companion?: string;
  available?: string;
  cost: number;
  effects: Effect[];
  /** 做完活动后可能接着播放的剧情图 */
  follow: string[];
}

interface Config {
  slots: string[];
  slotNames: Record<string, string>;
  endDay: number | null;
  /** 日程消耗的变量 */
  energy?: string;
  plan: ({ events: string } | { schedule: true })[];
  nightly: {
    restore: { variable: string; add: number }[];
    /** 角色数值每晚向目标值回落一半 */
    settle: { characterVariable: string; toward: number }[];
  };
  companionWhen?: string;
  maxIdleDays: number;
  activities: Activity[];
}

const configSchema = (kit: SchemaKit) =>
  z
    .object({
      slots: z.array(Id).min(1),
      /** 时段 → 编辑器里显示的中文名，可不填 */
      slotNames: z.record(Id, z.string()).default({}),
      endDay: z.number().int().positive().nullable().default(null),
      energy: z.string().optional(),
      plan: z
        .array(z.union([z.object({ events: Id }).strict(), z.object({ schedule: z.literal(true) }).strict()]))
        .min(1)
        .default([{ schedule: true }]),
      nightly: z
        .object({
          restore: z.array(z.object({ variable: z.string(), add: z.number() }).strict()).default([]),
          settle: z.array(z.object({ characterVariable: z.string(), toward: z.number() }).strict()).default([]),
        })
        .strict()
        .default({}),
      companionWhen: Expr.optional(),
      maxIdleDays: z.number().int().positive().default(365),
      activities: z
        .array(
          z
            .object({
              id: Id,
              name: z.string().min(1),
              slots: z.array(Id).min(1),
              companion: Id.optional(),
              available: Expr.optional(),
              cost: z.number().nonnegative().default(0),
              effects: z.array(kit.effect).default([]),
              follow: z.array(Id).default([]),
            })
            .strict(),
        )
        .default([]),
    })
    .strict();

interface State {
  day: number;
  slot: number;
}

export interface CalendarService {
  slots: readonly string[];
  activities: readonly Activity[];
  activity(id: string): Activity | undefined;
  currentSlot(run: Run): string;
}

const SLOT_ORIGIN = 'slot';
const FOLLOW_ORIGIN = 'follow';

const pick = <T>(rand: () => number, xs: readonly T[]): T | undefined => xs[Math.floor(rand() * xs.length)];

export const calendarModule: ModuleDef = {
  id: 'calendar',
  config: configSchema,
  index: { activity: 'activities' },
  nodes: () => ({ schedule: z.object({ type: z.literal('schedule'), next: NodeRef }).strict() }),
  editor: {
    ...calendarData,
    nodes: {
      schedule: {
        label: '安排日程',
        group: 'logic',
        description: '在剧情中途让玩家选一个当前时段的日程活动，选完继续',
        fields: [{ key: 'next', label: '选完后', control: { kind: 'port' } }],
        ports: (node) => (node.next === undefined ? [] : [{ path: ['next'], label: '选完后' }]),
        create: () => ({ type: 'schedule', next: 'end' }),
      },
    },
  },
  setup(ctx) {
    const config = ctx.config as Config;
    const byId = new Map<string, Activity>();
    for (const a of config.activities) {
      if (byId.has(a.id)) throw new ContentError(`活动 id 重复：${a.id}`);
      byId.set(a.id, a);
    }
    const state = (run: Run) => run.moduleState<State>('calendar');
    const currentSlot = (run: Run) => config.slots[state(run).slot] ?? '';
    const pool = () => ctx.lookup<PoolService>('pool');

    function openSchedule(run: Run, slot: string, resume?: Resume): boolean {
      const energy = config.energy;
      const open = config.activities.filter(
        (a) => a.slots.includes(slot) && (!energy || run.read(energy) >= a.cost) && run.test(a.available),
      );
      if (!open.length) return false;
      const companions = ctx.characters.map((c) => c.id).filter((id) => run.test(config.companionWhen, id));
      run.emit({
        t: 'openSchedule',
        activities: open.map((a) => ({
          id: a.id,
          name: a.name,
          cost: a.cost,
          ...(a.companion ? { companion: a.companion } : {}),
        })),
        companions,
      });
      run.state.pending = {
        kind: 'schedule',
        activities: open.map((a) => a.id),
        companions,
        ...(resume ? { resume } : {}),
      };
      return true;
    }

    function nightSettlement(run: Run): void {
      for (const r of config.nightly.restore) run.writeRaw(r.variable, run.read(r.variable) + r.add);
      for (const rule of config.nightly.settle) {
        for (const c of ctx.characters) {
          const key = `${c.id}.${rule.characterVariable}`;
          if (!run.project.variables.has(key)) continue;
          run.writeRaw(key, rule.toward + Math.trunc((run.read(key) - rule.toward) / 2));
        }
      }
      for (const m of run.project.modules) m.hooks.periodEnd?.(run);
      run.normalize();
    }

    function advanceSlot(run: Run): void {
      const s = state(run);
      if (s.slot >= config.slots.length - 1) {
        nightSettlement(run);
        s.day += 1;
        s.slot = 0;
      } else {
        s.slot += 1;
      }
      run.emit({ t: 'checkpoint', reason: 'slot' });
      run.state.phase = { k: 'idle' };
    }

    function beginSlot(run: Run): void {
      const s = state(run);
      if (s.slot === 0) {
        if (config.endDay !== null && s.day > config.endDay) {
          run.requestClose(null, null);
          run.state.phase = { k: 'closing' };
          return;
        }
        run.emit({ t: 'dayBegin', day: s.day });
      }
      const slot = currentSlot(run);
      run.emit({ t: 'slotBegin', day: s.day, slot });
      for (const item of config.plan) {
        if ('events' in item) {
          const flow = pool()?.pick(run, item.events, slot);
          if (flow) return run.startFlow(flow, SLOT_ORIGIN);
        } else if (openSchedule(run, slot)) return;
      }
      advanceSlot(run);
    }

    const service: CalendarService = {
      slots: config.slots,
      activities: config.activities,
      activity: (id) => byId.get(id),
      currentSlot,
    };

    return {
      service,
      initState: (): State => ({ day: 1, slot: 0 }),
      globals: {
        day: { get: (run) => state(run).day },
        slot: { get: currentSlot, literal: (lit) => (config.slots.includes(lit) ? null : `时段不存在 '${lit}'`) },
      },
      clock: (s) => (s.modules.calendar as State).day,
      stalled: (run, start) =>
        state(run).day - start > config.maxIdleDays
          ? `连续 ${config.maxIdleDays} 天没有任何需要玩家操作的内容，请检查剧情与活动`
          : null,
      idle: beginSlot,
      origins: { [SLOT_ORIGIN]: advanceSlot, [FOLLOW_ORIGIN]: advanceSlot },
      nodes: {
        schedule: {
          run(run, node, at) {
            const next = (node as unknown as { next: string }).next;
            if (!openSchedule(run, currentSlot(run), { flowId: at.flowId, nodeId: next, origin: at.origin })) {
              run.goto(at, next);
            }
          },
          next: (node) => [(node as unknown as { next: string }).next],
        },
      },
      pending: {
        schedule(run, pending, action) {
          const p = pending as PendingOf<'schedule'>;
          if (action.t !== 'schedule') throw new EngineError(`当前等待日程选择，收到 ${action.t}`);
          const a = action as ActionOf<'schedule'>;
          if (!p.activities.includes(a.activity)) throw new EngineError(`活动 ${a.activity} 当前不可选`);
          const act = byId.get(a.activity);
          if (!act) throw new EngineError(`未知活动 ${a.activity}`);
          if (act.companion === 'any' && a.companion !== undefined && !p.companions.includes(a.companion)) {
            throw new EngineError(`${a.companion} 不能同行`);
          }
          if (config.energy) run.applyEffect({ add: { target: config.energy, value: -act.cost } });
          for (const e of act.effects) run.applyEffect(e);
          if (p.resume) return run.goto(p.resume, p.resume.nodeId);
          const follow = pool()?.pickFollow(run, act.follow);
          if (follow) run.startFlow(follow, FOLLOW_ORIGIN);
          else advanceSlot(run);
        },
      },
      invariants(run) {
        const s = state(run);
        const out: string[] = [];
        if (s.day < 1) out.push(`day=${s.day} < 1`);
        if (s.slot < 0 || s.slot >= config.slots.length) out.push(`时段下标越界：${s.slot}`);
        return out;
      },
      canClose: () => config.endDay !== null,
      references: () => config.activities.flatMap((a) => a.follow),
      validate(v) {
        const at = (message: string, severity: 'error' | 'warning' = 'error') =>
          v.add(severity, 'module', 'calendar', '模块 calendar', message);
        if (config.energy && !v.project.variables.has(config.energy)) at(`energy 指向未声明的变量 ${config.energy}`);
        for (const r of config.nightly.restore)
          if (!v.project.variables.has(r.variable)) at(`未声明的变量 ${r.variable}`);
        for (const r of config.nightly.settle) {
          if (!v.project.characterVariables.has(r.characterVariable)) at(`没有角色数值 ${r.characterVariable}`);
        }
        const first = v.project.characters[0];
        if (first) v.expr(config.companionWhen, 'module', 'calendar', '模块 calendar / companionWhen', first.id);
        const groups = config.plan.flatMap((i) => ('events' in i ? [i.events] : []));
        for (const g of groups) {
          if (!pool()) at(`时段计划用到了事件池分组 ${g}，但没有启用事件池模块`);
          else if (!pool()?.hasGroup(g)) at(`事件池没有分组 ${g}`);
        }

        for (const a of config.activities) {
          const where = `活动 ${a.id}`;
          if (a.companion && a.companion !== 'any' && !v.isCharacter(a.companion)) {
            v.add('error', 'activity', a.id, where, `同行角色不存在：${a.companion}`);
          }
          for (const s of a.slots)
            if (!config.slots.includes(s)) v.add('error', 'activity', a.id, where, `时段不存在：${s}`);
          v.expr(a.available, 'activity', a.id, where);
          a.effects.forEach((e) => v.effect(e, 'activity', a.id, where));
          for (const f of a.follow) {
            const flow = v.project.flowById.get(f);
            if (!flow) v.add('error', 'activity', a.id, where, `follow 引用了不存在的剧情图 ${f}`);
            else if (!pool()?.accepts(flow))
              v.add('error', 'activity', a.id, where, `follow 引用的 ${f} 不属于事件池（如结局场景）`);
          }
        }

        const scheduleAt = config.plan.findIndex((i) => 'schedule' in i);
        const fallbacks = config.plan.slice(scheduleAt + 1).flatMap((i) => ('events' in i ? [i.events] : []));
        for (const slot of config.slots) {
          const free = config.activities.some((a) => a.slots.includes(slot) && !a.available && a.cost === 0);
          if (free || fallbacks.some((g) => pool()?.guaranteed(g, slot))) continue;
          v.add(
            'warning',
            'module',
            'calendar',
            `时段 ${slot}`,
            '没有"无条件、零消耗"的活动，也没有"无条件、可重复"的保底剧情：某些状态下这个时段可能无事可做而被跳过',
          );
        }
      },
      sim: {
        pending: {
          schedule(_run, pending, rand, focus) {
            const p = pending as PendingOf<'schedule'>;
            const withFocus = focus ? p.activities.filter((id) => byId.get(id)?.companion === focus) : [];
            const id = pick(rand, withFocus.length ? withFocus : p.activities) ?? '';
            let companion: string | undefined;
            if (byId.get(id)?.companion === 'any') {
              companion = focus && p.companions.includes(focus) ? focus : pick(rand, p.companions);
            }
            return { t: 'schedule', activity: id, ...(companion ? { companion } : {}) };
          },
        },
        overLimit: (s, { maxStamp }) => (s.modules.calendar as State).day > maxStamp,
      },
    };
  },
};
