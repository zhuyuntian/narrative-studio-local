/**
 * 模拟器：无界面批量跑局，用于发现卡死、到不了的结局、从不触发的剧情。
 * 纯逻辑；怎么应对各模块的等待、怎么给选项打分，由模块的 sim 钩子提供。
 */
import {
  newGame,
  replay,
  Run,
  step,
  type Action,
  type ChoiceNode,
  type GameState,
  type Pending,
  type PendingKind,
  type Project,
  type SimHooks,
  type StepResult,
} from '@studio/kernel';

export interface SimOptions {
  runs: number;
  seed: number;
  /** 时间戳超过这个值仍未结束 → 判定为卡住 */
  maxStamp: number;
  maxActions: number;
}

export interface StuckSample {
  policy: string;
  seed: number;
  stamp: number;
  lastFlow: string | null;
  state: GameState;
}

export interface SimReport {
  runs: number;
  finished: number;
  stuck: number;
  errors: number;
  policies: Record<string, { runs: number; finished: number; stuck: number }>;
  /** 角色 → 结局 → 次数 */
  outcomes: Record<string, Record<string, number>>;
  commonOutcomes: Record<string, number>;
  closeStamp: { min: number; avg: number; max: number } | null;
  /** 进入终局时各模块记录的统计：项 → 值 → 次数 */
  atClose: Record<string, Record<string, number>>;
  flowCounts: Record<string, number>;
  neverFired: string[];
  outcomesNeverReached: string[];
  diagnostics: Record<string, { count: number; samples: string[] }>;
  /** 启用回溯时：各坏结局（剧情图/结束节点）被触发的次数；触发后回到选择接着跑 */
  failEnds: Record<string, number>;
  /** 各限时选择（剧情图/节点）超时的次数 */
  timeouts: Record<string, number>;
  stuckSamples: StuckSample[];
  errorSamples: { policy: string; seed: number; stamp: number; message: string }[];
}

// 模拟器自己的随机数（与游戏内随机无关）
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rand: () => number, xs: readonly T[]): T | undefined => xs[Math.floor(rand() * xs.length)];

interface Policy {
  name: string;
  focus: string | null;
}

/** 在回避表里代表"超时" */
const TIMEOUT = -1;

/** 一局里最多回到选择这么多次，超过算卡住（所有分支都通向坏结局） */
const MAX_REWINDS = 50;

function decide(
  project: Project,
  hooks: SimHooks[],
  state: GameState,
  rand: () => number,
  focus: string | null,
  avoid: ReadonlyMap<string, ReadonlySet<number>> = new Map(),
): Action {
  const p = state.pending;
  if (!p || p.kind === 'advance' || p.kind === 'finished') return { t: 'advance' };
  if (p.kind === 'choice') {
    // 限时选择：超时也是一种可能（和每个选项机会均等）
    const timed = p.timer !== undefined;
    const all = timed ? [...p.visible, TIMEOUT] : p.visible;
    const toAction = (i: number): Action => (i === TIMEOUT ? { t: 'timeout' } : { t: 'choose', index: i });
    // 回到这个选择重来时，先试没选过的
    const tried = avoid.get(p.point);
    const fresh = tried ? all.filter((i) => !tried.has(i)) : [];
    if (fresh.length) return toAction(pick(rand, fresh) ?? 0);
    if (timed && rand() < 1 / all.length) return { t: 'timeout' };
    if (!focus) return { t: 'choose', index: pick(rand, p.visible) ?? 0 };
    const node = project.flowById.get(p.flowId)?.nodes[p.nodeId] as unknown as ChoiceNode | undefined;
    if (node?.type !== 'choice') return { t: 'choose', index: p.visible[0] ?? 0 };
    const score = (i: number) =>
      (node.options[i]?.effects ?? []).reduce(
        (sum, e) => sum + hooks.reduce((s, h) => s + (h.scoreEffect?.(e, focus) ?? 0), 0),
        0,
      );
    const best = Math.max(...p.visible.map(score));
    return { t: 'choose', index: pick(rand, p.visible.filter((i) => score(i) === best)) ?? 0 };
  }
  const { kind } = p as { kind: PendingKind };
  for (const h of hooks) {
    const handler = h.pending?.[kind];
    if (handler) return handler(new Run(project, state), p as Pending, rand, focus);
  }
  throw new Error(`没有模块知道怎么模拟等待类型 ${kind}`);
}

export function runSim(project: Project, opts: SimOptions): SimReport {
  const hooks = project.modules.flatMap((m) => (m.hooks.sim ? [m.hooks.sim] : []));
  const policies: Policy[] = [
    { name: 'random', focus: null },
    ...project.characters.map((c) => ({ name: `focus:${c.id}`, focus: c.id })),
  ];
  const report: SimReport = {
    runs: 0,
    finished: 0,
    stuck: 0,
    errors: 0,
    policies: {},
    outcomes: Object.fromEntries(project.characters.map((c) => [c.id, {}])),
    commonOutcomes: {},
    closeStamp: null,
    atClose: {},
    flowCounts: {},
    neverFired: [],
    outcomesNeverReached: [],
    diagnostics: {},
    failEnds: {},
    timeouts: {},
    stuckSamples: [],
    errorSamples: [],
  };
  const closeStamps: number[] = [];
  const bump = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);

  for (let i = 0; i < opts.runs; i++) {
    const policy = policies[i % policies.length];
    if (!policy) continue;
    const seed = (opts.seed + i * 7919) >>> 0;
    const rand = mulberry32(seed ^ 0xa5a5a5a5);
    const pr = (report.policies[policy.name] ??= { runs: 0, finished: 0, stuck: 0 });
    report.runs++;
    pr.runs++;
    let res: StepResult | null = null;
    let lastFlow: string | null = null;
    let closeStamp: number | null = null;
    let observed: Record<string, string> = {};
    const now = (s: GameState) => project.clock?.(s) ?? 0;
    /** 这一局做过的操作，回到选择时截断后重放 */
    const taken: Action[] = [];
    let chapterStart = 0;
    let rewinds = 0;
    let lastEnd: string | null = null;
    const avoid = new Map<string, Set<number>>();
    try {
      res = newGame(project, { seed, runId: `sim-${i}` });
      for (let actions = 0; ; actions++) {
        for (const cmd of res.commands) {
          // 章节、回溯模块的命令（模拟器不依赖模块包，按名字认）
          const loose = cmd as { t: string; flowId?: string; nodeId?: string };
          if (loose.t === 'chapterEnter') chapterStart = taken.length;
          if (loose.t === 'endReached') lastEnd = `${loose.flowId ?? ''}/${loose.nodeId ?? ''}`;
          if (cmd.t === 'flowBegin') {
            lastFlow = cmd.flowId;
            bump(report.flowCounts, cmd.flowId);
          }
          if (cmd.t === 'checkpoint' && cmd.reason === 'finale' && closeStamp === null) {
            closeStamp = now(res.state);
            for (const h of hooks) observed = { ...observed, ...h.observeAtClose?.(res.state) };
          }
        }
        for (const d of res.diagnostics) {
          const entry = (report.diagnostics[d.code] ??= { count: 0, samples: [] });
          entry.count++;
          if (entry.samples.length < 3 && !entry.samples.includes(d.message)) entry.samples.push(d.message);
        }
        const s: GameState = res.state;
        if (s.pending?.kind === 'finished') {
          for (const h of hooks) {
            const o = h.outcomes?.(s);
            if (!o) continue;
            for (const [id, e] of Object.entries(o.characters)) bump((report.outcomes[id] ??= {}), e);
            if (o.common) bump(report.commonOutcomes, o.common);
          }
          const target = hooks.reduce<ReturnType<NonNullable<SimHooks['rewind']>>>((t, h) => t ?? h.rewind?.(s) ?? null, null);
          if (target && rewinds < MAX_REWINDS) {
            // 坏结局：计入结局分布，回到选择接着跑
            if (lastEnd) bump(report.failEnds, lastEnd);
            rewinds++;
            closeStamp = null;
            observed = {};
            const keep = target.kind === 'choice' ? target.actionIndex : chapterStart;
            if (target.kind === 'choice') {
              const set = avoid.get(target.point) ?? new Set<number>();
              set.add(target.chosen);
              if (s.choices.find((c) => c.actionIndex === target.actionIndex)?.timedOut) set.add(TIMEOUT);
              avoid.set(target.point, set);
            }
            taken.length = keep;
            res = replay(project, { seed, runId: `sim-${i}` }, taken);
            continue;
          }
          if (target) {
            report.stuck++;
            pr.stuck++;
            if (report.stuckSamples.length < 50) {
              report.stuckSamples.push({ policy: policy.name, seed, stamp: now(s), lastFlow, state: s });
            }
            break;
          }
          report.finished++;
          pr.finished++;
          if (closeStamp !== null) closeStamps.push(closeStamp);
          for (const [k, v] of Object.entries(observed)) bump((report.atClose[k] ??= {}), v);
          break;
        }
        if (hooks.some((h) => h.overLimit?.(s, { maxStamp: opts.maxStamp })) || actions > opts.maxActions) {
          report.stuck++;
          pr.stuck++;
          if (report.stuckSamples.length < 50) {
            report.stuckSamples.push({ policy: policy.name, seed, stamp: now(s), lastFlow, state: s });
          }
          break;
        }
        const action = decide(project, hooks, s, rand, policy.focus, avoid);
        if (action.t === 'timeout' && s.pending?.kind === 'choice') bump(report.timeouts, `${s.pending.flowId}/${s.pending.nodeId}`);
        taken.push(action);
        res = step(project, s, action);
      }
    } catch (e) {
      report.errors++;
      if (report.errorSamples.length < 20) {
        report.errorSamples.push({ policy: policy.name, seed, stamp: res ? now(res.state) : 0, message: (e as Error).message });
      }
    }
  }

  if (closeStamps.length) {
    report.closeStamp = {
      min: Math.min(...closeStamps),
      max: Math.max(...closeStamps),
      avg: Math.round((closeStamps.reduce((a, b) => a + b, 0) / closeStamps.length) * 10) / 10,
    };
  }
  report.neverFired = project.flows
    .filter((f) => f.status === 'ready' && !hooks.some((h) => h.excludeFromCoverage?.(f)) && !report.flowCounts[f.id])
    .map((f) => f.id);
  const reached = new Set([
    ...Object.values(report.outcomes).flatMap((m) => Object.keys(m)),
    ...Object.keys(report.commonOutcomes),
  ]);
  report.outcomesNeverReached = hooks.flatMap((h) => h.possibleOutcomes?.() ?? []).filter((e) => !reached.has(e));
  return report;
}
