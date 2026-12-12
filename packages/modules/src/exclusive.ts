/**
 * 模块「唯一恋人」：某个关系阶段同一时间至多一人持有。
 * 只有 confess 节点能授予，只有 breakup 效果或离开该阶段能释放；这条规则由引擎强制，内容绕不过。
 */
import {
  ContentError,
  Id,
  NodeRef,
  asText,
  characterName,
  firstCharacter,
  type ModuleDef,
  type Run,
} from '@studio/kernel';
import { z } from 'zod';
import { exclusiveData } from './data-editors.ts';
import type { RelationsService } from './relations.ts';

const Config = z
  .object({
    /** 独占的关系阶段 */
    stage: Id,
    /** 分手后进入的阶段 */
    formerStage: Id,
    /** 条件表达式里表示"当前持有者"的变量名 */
    variable: Id.default('partner'),
    /** 条件表达式里表示"对别人有恋人的态度"的角色字段名 */
    attitudeField: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
      .default('attitudeTag'),
  })
  .strict();

/** 当别人持有独占阶段时，这个角色的反应 */
const CharacterData = z
  .object({
    /** 数值上限：数值名 → 上限 */
    caps: z.record(z.string(), z.number()).default({}),
    /** 每个时间周期结束时的增减：数值名 → 增量 */
    eachPeriod: z.record(z.string(), z.number()).default({}),
    tag: z.string().optional(),
  })
  .strict();
type CharacterData = z.infer<typeof CharacterData>;

const BreakupSpec = z.object({ character: Id }).strict();
type BreakupSpec = z.infer<typeof BreakupSpec>;

interface ConfessNode {
  type: 'confess';
  character: string;
  success: string;
  fail: string;
}

interface State {
  holder: string | null;
}

export interface ExclusiveService {
  holder(run: Run): string | null;
}

export const exclusiveModule: ModuleDef = {
  id: 'exclusive',
  requires: ['relations'],
  config: () => Config,
  character: () => CharacterData,
  effects: { breakup: BreakupSpec },
  nodes: () => ({
    confess: z.object({ type: z.literal('confess'), character: Id, success: NodeRef, fail: NodeRef }).strict(),
  }),
  editor: {
    ...exclusiveData,
    nodes: {
      confess: {
        label: '告白',
        group: 'logic',
        description: '向角色告白：满足门槛且没有别的恋人时成功。同一时间只能有一个恋人，由引擎保证',
        fields: [
          { key: 'character', label: '告白对象', control: { kind: 'character' } },
          { key: 'success', label: '成功', control: { kind: 'port' } },
          { key: 'fail', label: '失败', control: { kind: 'port' } },
        ],
        ports: () => [
          { path: ['success'], label: '成功' },
          { path: ['fail'], label: '失败' },
        ],
        create: (ctx) => ({ type: 'confess', character: firstCharacter(ctx), success: 'end', fail: 'end' }),
        summary: (node, ctx) => [`向 ${characterName(ctx, asText(node.character))} 告白`],
      },
    },
    effects: {
      breakup: {
        label: '分手',
        fields: [{ key: 'character', label: '角色', control: { kind: 'character' } }],
        create: (ctx) => ({ character: firstCharacter(ctx) }),
        summary: (s, ctx) => `与 ${characterName(ctx, asText(s.character))} 分手`,
      },
    },
  },
  setup(ctx) {
    const config = ctx.config as z.infer<typeof Config>;
    const relations = ctx.use<RelationsService>('relations');
    const data = new Map(
      ctx.characters.flatMap((c) => (c.ext.exclusive ? [[c.id, c.ext.exclusive as CharacterData] as const] : [])),
    );
    const state = (run: Run) => run.moduleState<State>('exclusive');
    const others = (run: Run, id: string) => {
      const h = state(run).holder;
      return h !== null && h !== id;
    };

    relations.reserve(config.stage);
    relations.forbidInitial(config.formerStage);
    relations.onChange((run, id, from) => {
      if (from === config.stage && state(run).holder === id) state(run).holder = null;
    });

    const service: ExclusiveService = { holder: (run) => state(run).holder };

    return {
      service,
      initState: (): State => ({ holder: null }),
      globals: {
        [config.variable]: {
          get: (run) => state(run).holder ?? 'none',
          literal: (lit) =>
            lit === 'none' || ctx.characters.some((c) => c.id === lit)
              ? null
              : `${config.variable} 不会等于 '${lit}'（应为角色 id 或 'none'）`,
        },
      },
      fields: {
        [config.attitudeField]: { get: (run, id) => (others(run, id) ? (data.get(id)?.tag ?? 'none') : 'none') },
      },
      limit(run, key, range) {
        const dot = key.indexOf('.');
        const id = key.slice(0, dot);
        const cap = data.get(id)?.caps[key.slice(dot + 1)];
        return cap !== undefined && others(run, id) ? { min: range.min, max: Math.min(range.max, cap) } : range;
      },
      periodEnd(run) {
        for (const [id, d] of data) {
          if (!others(run, id)) continue;
          for (const [name, delta] of Object.entries(d.eachPeriod)) {
            run.writeRaw(`${id}.${name}`, run.read(`${id}.${name}`) + delta);
          }
        }
      },
      effects: {
        breakup: {
          apply(run, spec, where) {
            const { character } = spec as BreakupSpec;
            if (state(run).holder !== character) {
              run.diag('breakup_noop', `${character} 当前不是恋人，breakup 无效`, where);
              return;
            }
            relations.setStage(run, character, config.formerStage);
            run.normalize();
          },
          check(v, spec, kind, id, where) {
            const { character } = spec as BreakupSpec;
            if (!relations.has(character)) v.add('error', kind, id, where, `未知角色 ${character}`);
          },
        },
      },
      nodes: {
        confess: {
          run(run, node, at) {
            const n = node as unknown as ConfessNode;
            const target = n.character;
            if (!relations.has(target)) throw new ContentError(`告白对象不存在：${target}`);
            const holder = state(run).holder;
            const ok =
              holder === target || (holder === null && run.test(relations.threshold(target, config.stage), target));
            if (ok && holder !== target) {
              const from = relations.stageOf(run, target);
              state(run).holder = target;
              relations.assign(run, target, config.stage);
              run.normalize();
              run.emit({ t: 'relationChange', character: target, from, to: config.stage });
            }
            if (!ok) {
              run.diag(
                'confess_fail',
                holder ? `已有恋人 ${holder}，向 ${target} 告白失败` : `${target} 未满足告白门槛`,
                { flowId: at.flowId, nodeId: at.nodeId },
              );
            }
            run.goto(at, ok ? n.success : n.fail);
          },
          next: (node) => {
            const n = node as unknown as ConfessNode;
            return [n.success, n.fail];
          },
          check(v, node, flow, where) {
            const { character } = node as unknown as ConfessNode;
            if (!relations.has(character)) v.add('error', 'flow', flow.id, where, `告白对象不存在：${character}`);
          },
        },
      },
      invariants(run) {
        const out: string[] = [];
        const holding = ctx.characters.filter(
          (c) => relations.has(c.id) && relations.stageOf(run, c.id) === config.stage,
        );
        const holder = state(run).holder;
        if (holding.length > 1) out.push(`同时有多个恋人：${holding.map((c) => c.id).join(', ')}`);
        if (holder !== null) {
          if (!relations.has(holder)) out.push(`恋人指向不存在的角色：${holder}`);
          else if (relations.stageOf(run, holder) !== config.stage) {
            out.push(`恋人是 ${holder} 但其阶段为 ${relations.stageOf(run, holder)}`);
          }
        } else if (holding.length > 0) {
          out.push(`没有恋人但 ${holding[0]?.id} 的阶段为 ${config.stage}`);
        }
        return out;
      },
      validate(v) {
        for (const s of [config.stage, config.formerStage]) {
          if (!relations.stages.includes(s))
            v.add('error', 'module', 'exclusive', '模块 exclusive', `关系阶段不存在 ${s}`);
        }
        for (const [id, d] of data) {
          for (const name of [...Object.keys(d.caps), ...Object.keys(d.eachPeriod)]) {
            if (!v.project.variables.has(`${id}.${name}`)) {
              v.add('error', 'character', id, `角色 ${id}`, `没有数值 ${name}`);
            }
          }
        }
      },
      sim: {
        scoreEffect: (effect, id) => ((effect.breakup as BreakupSpec | undefined)?.character === id ? -100 : 0),
        observeAtClose: (s) => ({ holder: (s.modules.exclusive as State).holder ?? 'none' }),
      },
    };
  },
};
