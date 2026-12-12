/**
 * 模块「事件池调度」：剧情图带触发条件、重复规则和权重；按分级挑一张播放。
 */
import { ContentError, Expr, Id, pickWeighted, type Flow, type ModuleDef, type Run } from '@studio/kernel';
import { z } from 'zod';
import { poolData } from './data-editors.ts';
import type { CalendarService } from './calendar.ts';

const Config = z
  .object({
    /** 剧情图分类（flow.kind）→ 级别与所属分组。同一次挑选里级别高的优先 */
    kinds: z.record(Id, z.object({ rank: z.number(), group: Id, label: z.string().optional() }).strict()),
    groupNames: z.record(Id, z.string()).optional(),
  })
  .strict();

const Repeat = z.union([
  z.enum(['once', 'always']),
  z
    .object({ cooldownDays: z.number().int().nonnegative().default(0), max: z.number().int().positive().optional() })
    .strict(),
]);

const FlowData = z
  .object({
    trigger: z
      .object({
        slots: z.array(Id).min(1),
        days: z
          .object({ from: z.number().int().positive().optional(), to: z.number().int().positive().optional() })
          .strict()
          .optional(),
        when: Expr.default('true'),
      })
      .strict()
      .optional(),
    repeat: Repeat.default('once'),
    weight: z.number().positive().default(1),
  })
  .strict();
type FlowData = z.infer<typeof FlowData>;

export interface PoolService {
  hasGroup(group: string): boolean;
  accepts(flow: Flow): boolean;
  /** 从某个分组里挑一张当前时段可触发的剧情图 */
  pick(run: Run, group: string, slot: string): Flow | null;
  /** 从指定的若干张里挑（忽略时段） */
  pickFollow(run: Run, ids: readonly string[]): Flow | null;
  /** 这个分组在这个时段是否有无条件、可无限重复的保底剧情 */
  guaranteed(group: string, slot: string): boolean;
}

export const poolModule: ModuleDef = {
  id: 'pool',
  requires: ['calendar'],
  config: () => Config,
  flow: () => FlowData,
  editor: poolData,
  setup(ctx) {
    const config = ctx.config as z.infer<typeof Config>;
    const calendar = ctx.use<CalendarService>('calendar');
    const dataOf = (f: Flow) => f.ext.pool as FlowData | undefined;
    const accepts = (f: Flow) => config.kinds[f.kind] !== undefined && dataOf(f) !== undefined;

    function eligible(run: Run, f: Flow, slot: string | null): boolean {
      if (f.status !== 'ready' || !accepts(f)) return false;
      const d = dataOf(f);
      const t = d?.trigger;
      if (!d || !t) return false;
      if (slot !== null && !t.slots.includes(slot)) return false;
      const day = run.now();
      if (t.days?.from !== undefined && day < t.days.from) return false;
      if (t.days?.to !== undefined && day > t.days.to) return false;
      const seen = run.state.visits[f.id];
      if (seen) {
        const rep = d.repeat;
        if (rep === 'once') return false;
        if (rep !== 'always') {
          if (rep.max !== undefined && seen.count >= rep.max) return false;
          if (day - seen.stamp < rep.cooldownDays) return false;
        }
      }
      return run.test(t.when, f.owner);
    }

    function choose(run: Run, list: Flow[]): Flow | null {
      if (!list.length) return null;
      const rank = (f: Flow) => config.kinds[f.kind]?.rank ?? 0;
      const best = Math.max(...list.map(rank));
      const top = list.filter((f) => rank(f) === best);
      const i = pickWeighted(
        run.state.rng,
        top.map((f) => dataOf(f)?.weight ?? 1),
      );
      const chosen = top[i] ?? top[0];
      if (!chosen) throw new ContentError('候选剧情为空');
      return chosen;
    }

    const service: PoolService = {
      hasGroup: (group) => Object.values(config.kinds).some((k) => k.group === group),
      accepts,
      pick: (run, group, slot) =>
        choose(
          run,
          ctx.flows.filter((f) => config.kinds[f.kind]?.group === group && eligible(run, f, slot)),
        ),
      pickFollow: (run, ids) =>
        choose(
          run,
          ids.map((id) => run.project.flowById.get(id)).filter((f): f is Flow => !!f && eligible(run, f, null)),
        ),
      guaranteed: (group, slot) =>
        ctx.flows.some((f) => {
          const d = dataOf(f);
          return (
            config.kinds[f.kind]?.group === group &&
            f.status === 'ready' &&
            !!d?.trigger?.slots.includes(slot) &&
            d.trigger.when.trim() === 'true' &&
            d.repeat === 'always'
          );
        }),
    };

    return {
      service,
      roots: () => ctx.flows.filter((f) => accepts(f) && dataOf(f)?.trigger).map((f) => f.id),
      validate(v) {
        for (const f of ctx.flows) {
          const d = dataOf(f);
          const where = `剧情图 ${f.id}`;
          if (!config.kinds[f.kind]) {
            if (d) v.add('error', 'flow', f.id, where, `分类 ${f.kind} 没有在事件池模块里声明`);
            continue;
          }
          const t = d?.trigger;
          if (t) {
            for (const s of t.slots) {
              if (!calendar.slots.includes(s)) v.add('error', 'flow', f.id, where, `时段不存在：${s}`);
            }
            if (t.days?.from !== undefined && t.days.to !== undefined && t.days.from > t.days.to) {
              v.add('error', 'flow', f.id, where, `days.from (${t.days.from}) 大于 days.to (${t.days.to})`);
            }
            v.expr(t.when, 'flow', f.id, `${where} / trigger`, f.owner);
          }
        }
      },
    };
  },
};
