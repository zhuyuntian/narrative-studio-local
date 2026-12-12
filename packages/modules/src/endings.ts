/**
 * 模块「多结局结算」：进入终局时一次性给每个角色结算结局，再依次播放结局场景。
 */
import { COMMON_OWNER, Expr, Id, ORIGIN_CLOSING, type Diagnostic, type ModuleDef, type Run } from '@studio/kernel';
import { z } from 'zod';
import { endingsData } from './data-editors.ts';

declare module '@studio/kernel' {
  interface CommandMap {
    endingBegin: { character: string; ending: string; title: string };
    finaleSummary: { endings: Record<string, string>; epilogue: string | null };
  }
}

const Ending = z.object({ id: Id, title: z.string().min(1), when: Expr.optional() }).strict();
type Ending = z.infer<typeof Ending>;

const Config = z
  .object({
    epilogues: z.array(Ending).default([]),
    /** 结局场景的播放顺序：依次按这些角色属性排序，最后按角色 id */
    order: z
      .array(
        z.union([
          z.object({ field: z.string(), ranking: z.array(z.string()).min(1) }).strict(),
          z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) }).strict(),
        ]),
      )
      .default([]),
  })
  .strict();

const CharacterData = z.array(Ending).min(1, '至少要有一个结局（最后一项为兜底）');
const FlowData = z.object({ scene: Id }).strict();

export interface FinaleState {
  /** 进入终局时一次性算出的结局 */
  endings: Record<string, string>;
  epilogue: string | null;
  /** 播放顺序：角色 id，或 `epilogue:<id>` */
  order: string[];
  index: number;
  lockedBy: string | null;
}

interface State {
  finale: FinaleState | null;
}

export interface EndingsService {
  /** 终局结算：只读状态 */
  settle(run: Run, locked: string | null, trigger: string | null): FinaleState & { diagnostics: Diagnostic[] };
  title(endingId: string): string;
}

const EPILOGUE = 'epilogue:';

export const endingsModule: ModuleDef = {
  id: 'endings',
  config: () => Config,
  character: () => CharacterData,
  flow: () => FlowData,
  index: { epilogue: 'epilogues' },
  editor: endingsData,
  setup(ctx) {
    const config = ctx.config as z.infer<typeof Config>;
    const lists = new Map(
      ctx.characters.flatMap((c) => (c.ext.endings ? [[c.id, c.ext.endings as Ending[]] as const] : [])),
    );
    const owner = new Map<string, string>();
    const defs = new Map<string, Ending>();
    const declared = [
      ...[...lists].flatMap(([id, list]) => list.map((e) => [e, id] as const)),
      ...config.epilogues.map((e) => [e, COMMON_OWNER] as const),
    ];
    for (const [e, who] of declared) {
      owner.set(e.id, who);
      defs.set(e.id, e);
    }
    const sceneOf = (f: (typeof ctx.flows)[number]) => (f.ext.endings as z.infer<typeof FlowData> | undefined)?.scene;
    const scenes = new Map<string, (typeof ctx.flows)[number]>();
    for (const f of ctx.flows) {
      const ending = sceneOf(f);
      if (ending && f.status === 'ready') scenes.set(ending, f);
    }
    const state = (run: Run) => run.moduleState<State>('endings');
    const finale = (run: Run) => {
      const f = state(run).finale;
      if (!f) throw new Error('终局状态缺失');
      return f;
    };

    const valueOf = (run: Run, id: string, field: string) => {
      const f = run.project.fields.get(field);
      return f ? f.get(run, id) : run.read(`${id}.${field}`);
    };
    const compare = (run: Run, a: string, b: string) => {
      for (const rule of config.order) {
        const va = valueOf(run, a, rule.field);
        const vb = valueOf(run, b, rule.field);
        let d: number;
        if ('ranking' in rule) {
          const pos = (v: unknown) => {
            const i = rule.ranking.indexOf(String(v));
            return i < 0 ? rule.ranking.length : i;
          };
          d = pos(va) - pos(vb);
        } else {
          d = (Number(va) - Number(vb)) * (rule.direction === 'asc' ? 1 : -1);
        }
        if (d) return d;
      }
      return a.localeCompare(b);
    };

    const settle: EndingsService['settle'] = (run, locked, trigger) => {
      // chance() 会推进随机游标：条件在副本上判定，不污染原状态
      const scratch = run.fork();
      const diagnostics: Diagnostic[] = [];
      const lockedOwner = locked ? owner.get(locked) : undefined;
      if (locked && !lockedOwner)
        diagnostics.push({ code: 'unknown_ending', message: `锁定的结局 ${locked} 不存在，忽略锁定` });

      const endings: Record<string, string> = {};
      for (const [id, list] of lists) {
        if (lockedOwner === id && locked) {
          endings[id] = locked;
          continue;
        }
        const hit = list.find((e) => scratch.test(e.when, id));
        const chosen = hit ?? list[list.length - 1];
        if (!hit) diagnostics.push({ code: 'ending_no_match', message: `${id} 没有成立的结局，使用最后一项兜底` });
        if (chosen) endings[id] = chosen.id;
      }

      const epilogue =
        lockedOwner === COMMON_OWNER && locked
          ? locked
          : (config.epilogues.find((e) => scratch.test(e.when))?.id ?? null);

      const first = lockedOwner && lockedOwner !== COMMON_OWNER ? lockedOwner : trigger;
      const rest = [...lists.keys()].filter((id) => id !== first).sort((a, b) => compare(run, a, b));
      const order = [...(first && lists.has(first) ? [first] : []), ...rest];
      if (epilogue) order.push(`${EPILOGUE}${epilogue}`);
      return { endings, epilogue, order, index: 0, lockedBy: locked, diagnostics };
    };

    const title = (id: string) => defs.get(id)?.title ?? id;
    const service: EndingsService = { settle, title };

    return {
      service,
      roots: () => [...scenes.values()].map((f) => f.id),
      initState: (): State => ({ finale: null }),
      closer: {
        begin(run, { locked, trigger }) {
          const { diagnostics, ...result } = settle(run, locked, trigger);
          run.diagnostics.push(...diagnostics);
          state(run).finale = result;
        },
        step(run) {
          const f = finale(run);
          if (f.index >= f.order.length) {
            run.emit({ t: 'finaleSummary', endings: f.endings, epilogue: f.epilogue });
            return 'done';
          }
          const entry = f.order[f.index] ?? '';
          const isEpilogue = entry.startsWith(EPILOGUE);
          const ending = isEpilogue ? entry.slice(EPILOGUE.length) : (f.endings[entry] ?? '');
          run.emit({ t: 'endingBegin', character: isEpilogue ? COMMON_OWNER : entry, ending, title: title(ending) });
          const scene = scenes.get(ending);
          if (!scene) {
            run.diag('ending_scene_missing', `结局 ${ending} 没有结局场景，跳过演出`);
            f.index += 1;
          } else {
            run.startFlow(scene, ORIGIN_CLOSING);
          }
          return 'continue';
        },
        onFlowEnd(run) {
          finale(run).index += 1;
        },
      },
      validate(v) {
        const seen = new Set<string>();
        for (const e of config.epilogues) v.expr(e.when, 'epilogue', e.id, `通用尾声 ${e.id}`);
        for (const [e, who] of declared) {
          const [kind, id] = who === COMMON_OWNER ? ['epilogue', e.id] : ['character', who];
          if (seen.has(e.id)) v.add('error', kind, id, `结局 ${e.id}`, `结局 id 重复：${e.id}`);
          seen.add(e.id);
          const found = ctx.flows.filter((f) => sceneOf(f) === e.id).map((f) => f.id);
          if (found.length === 0) v.add('error', kind, id, `结局 ${e.id}`, '没有对应的结局场景');
          if (found.length > 1) v.add('error', kind, id, `结局 ${e.id}`, `有多个结局场景：${found.join(', ')}`);
        }
        for (const [id, list] of lists) {
          list.forEach((e, i) => {
            v.expr(e.when, 'character', id, `角色 ${id} / 结局 ${e.id}`, id);
            if (i === list.length - 1 && e.when !== undefined) {
              v.add('error', 'character', id, `角色 ${id}`, `结局列表最后一项（${e.id}）必须不写 when，作为兜底结局`);
            }
          });
        }
        for (const f of ctx.flows) {
          const where = `剧情图 ${f.id}`;
          const ending = sceneOf(f);
          if (ending) {
            if (!defs.has(ending)) v.add('error', 'flow', f.id, where, `结局 ${ending} 没有声明`);
            if ((f.ext.pool as { trigger?: unknown } | undefined)?.trigger) {
              v.add('error', 'flow', f.id, where, '结局场景不写触发条件，由终局结算播放');
            }
          }
          for (const [nid, n] of Object.entries(f.nodes)) {
            if (n.type !== 'end') continue;
            if (ending) v.add('error', 'flow', f.id, `${where} / 节点 ${nid}`, '结局场景里不能有 type: end');
            const locked = n.ending as string | undefined;
            if (locked && !defs.has(locked))
              v.add('error', 'flow', f.id, `${where} / 节点 ${nid}`, `锁定的结局 ${locked} 不存在`);
          }
        }
        for (const rule of config.order) {
          if (!v.project.fields.has(rule.field) && !v.project.characterVariables.has(rule.field)) {
            v.add('error', 'module', 'endings', '模块 endings', `order 里的属性 ${rule.field} 不存在`);
          }
        }
      },
      sim: {
        outcomes(s) {
          const f = (s.modules.endings as State).finale;
          return { characters: f?.endings ?? {}, common: f?.epilogue ?? null };
        },
        possibleOutcomes: () => [...owner.keys()],
        excludeFromCoverage: (f) => sceneOf(f) !== undefined,
      },
    };
  },
};
