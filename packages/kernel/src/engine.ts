/**
 * 叙事内核：step(project, state, action) → { state, commands, diagnostics }
 * 纯函数：不修改入参；不读时间；随机只用状态里的种子。
 */
import type { ChoiceNode } from './builtin.ts';
import { ContentError, EngineError } from './errors.ts';
import { assertInvariants } from './invariants.ts';
import type { Project } from './project.ts';
import { Run } from './run.ts';
import { ORIGIN_ENTRY, type Action, type GameState, type Pending, type PendingKind, type Scalar, type StepResult } from './types.ts';

export const ENGINE_VERSION = '0.1.0';

const MAX_INTERNAL_STEPS = 100_000;

/** 编辑器试玩用：从任意剧情图开始，并预设变量与开关 */
export interface DebugStart {
  /** 代替开局剧情图 */
  flow?: string;
  /** 从这张剧情图的这个节点开始（编辑器预览用）；不填从开始节点 */
  node?: string;
  vars?: Record<string, number>;
  /** 键的写法同 flag 效果：name 或 <角色id>.name */
  flags?: Record<string, Scalar>;
}

/**
 * 带进新一局的状态：数值、开关、看过的剧情、模块状态（如章节模块的进章记录）。
 * 来自旧版本内容时，认不出的数值、角色、剧情图、模块丢掉，缺的用初始值。
 */
export interface Carry {
  /** 游戏内随机数的位置：从记录开始时，随机结果和当初一样 */
  rng?: { seed: number; cursor: number };
  vars?: Record<string, number>;
  flags?: Record<string, Record<string, Scalar>>;
  visits?: Record<string, { count: number; stamp: number }>;
  modules?: Record<string, unknown>;
}

/** 正式的中途开局（如从章节菜单选一章）：从这张剧情图开始，状态用 carry */
export interface StartFrom {
  flow: string;
  carry?: Carry;
}

export interface NewGameOptions {
  seed: number;
  runId: string;
  debug?: DebugStart;
  start?: StartFrom;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 取出一份状态里能带进新一局的部分；skipModules 里的模块状态不带 */
export function carryOf(state: GameState, skipModules: readonly string[] = []): Carry {
  const modules = Object.fromEntries(Object.entries(state.modules).filter(([id]) => !skipModules.includes(id)));
  return clone({ rng: state.rng, vars: state.vars, flags: state.flags, visits: state.visits, modules });
}

function applyCarry(r: Run, carry: Carry): void {
  const { project, state } = r;
  const rng = carry.rng;
  if (rng && Number.isInteger(rng.seed) && Number.isInteger(rng.cursor) && rng.cursor >= 0)
    state.rng = { seed: rng.seed >>> 0, cursor: rng.cursor };
  for (const [key, value] of Object.entries(carry.vars ?? {})) {
    if (project.variables.has(key) && typeof value === 'number' && Number.isFinite(value)) state.vars[key] = value;
  }
  for (const [scope, flags] of Object.entries(carry.flags ?? {})) {
    if (scope !== '' && !project.characterById.has(scope)) continue;
    const kept = Object.entries(flags ?? {}).filter(([, v]) => ['boolean', 'number', 'string'].includes(typeof v));
    if (kept.length) state.flags[scope] = { ...state.flags[scope], ...Object.fromEntries(kept) };
  }
  for (const [id, v] of Object.entries(carry.visits ?? {})) {
    if (project.flowById.has(id) && typeof v?.count === 'number') state.visits[id] = { count: v.count, stamp: v.stamp ?? 0 };
  }
  for (const [id, v] of Object.entries(carry.modules ?? {})) {
    if (!(id in state.modules)) continue;
    const init = state.modules[id];
    const isObj = (x: unknown) => x !== null && typeof x === 'object' && !Array.isArray(x);
    state.modules[id] = isObj(init) && isObj(v) ? { ...(init as object), ...clone(v as object) } : clone(v);
  }
  r.normalize();
}

const result = (r: Run): StepResult => ({ state: r.state, commands: r.commands, diagnostics: r.diagnostics });

export function createInitialState(project: Project, opts: NewGameOptions): GameState {
  const modules: Record<string, unknown> = {};
  for (const m of project.modules) {
    const s = m.hooks.initState?.();
    if (s !== undefined) modules[m.id] = s;
  }
  const state: GameState = {
    schemaVersion: 1,
    contentVersion: project.bundle.manifest.version,
    rng: { seed: opts.seed >>> 0, cursor: 0 },
    run: { id: opts.runId, status: 'active' },
    vars: {},
    flags: {},
    visits: {},
    phase: { k: 'idle' },
    pending: null,
    choices: [],
    actionCount: 0,
    modules,
  };
  new Run(project, state).normalize();
  return state;
}

export function newGame(project: Project, opts: NewGameOptions): StepResult {
  const r = new Run(project, createInitialState(project, opts));
  if (opts.start?.carry) applyCarry(r, opts.start.carry);
  if (opts.debug) preset(r, opts.debug);
  const entry = opts.debug?.flow ?? opts.start?.flow ?? project.bundle.manifest.entry;
  if (entry) {
    const flow = r.mustFlow(entry);
    r.startFlow(flow, ORIGIN_ENTRY);
    if (opts.debug?.node && r.state.phase.k === 'node') {
      r.mustNode(flow, opts.debug.node);
      r.state.phase = { ...r.state.phase, nodeId: opts.debug.node };
    }
  }
  drive(r);
  assertInvariants(r);
  return result(r);
}

function preset(r: Run, debug: DebugStart): void {
  for (const [key, value] of Object.entries(debug.vars ?? {})) r.writeRaw(key, value);
  r.normalize();
  for (const [name, value] of Object.entries(debug.flags ?? {})) r.applyEffect({ flag: { name, value } });
}

export function step(project: Project, state: GameState, action: Action): StepResult {
  const r = new Run(project, JSON.parse(JSON.stringify(state)) as GameState);
  const p = r.state.pending;
  if (!p) throw new EngineError('当前没有等待输入，不能推进');
  r.state.pending = null;

  if (p.kind === 'finished') throw new EngineError('周目已结束');
  else if (p.kind === 'advance') {
    if (action.t !== 'advance' && action.t !== 'skip') throw new EngineError(`当前等待"继续"，收到 ${action.t}`);
  } else if (p.kind === 'choice') {
    const flow = r.mustFlow(p.flowId);
    const node = r.mustNode(flow, p.nodeId);
    if (node.type !== 'choice') throw new EngineError('状态与内容不一致：当前节点不是选项');
    const n = node as unknown as ChoiceNode;
    let index: number;
    if (action.t === 'choose') {
      if (!p.visible.includes(action.index)) throw new EngineError(`选项 ${action.index} 不可选`);
      index = action.index;
    } else if (action.t === 'timeout') {
      if (p.timer === undefined) throw new EngineError('这个选择没有限时，不能超时');
      index = timeoutPick(r, n, p.visible, { flowId: flow.id, nodeId: p.nodeId });
    } else throw new EngineError(`当前等待选择，收到 ${action.t}`);
    const opt = index >= 0 ? n.options[index] : undefined;
    if (index >= 0 && !opt) throw new EngineError(`选项 ${index} 不存在`);
    r.state.choices.push({
      point: p.point,
      flowId: flow.id,
      nodeId: p.nodeId,
      stamp: r.now(),
      chosen: index,
      ...(action.t === 'timeout' ? { timedOut: true as const } : {}),
      visible: p.visible,
      actionIndex: r.state.actionCount,
    });
    // 选择先落盘：运行时收到这个 checkpoint 必须先写存档成功，再播放后续命令
    r.emit({ t: 'checkpoint', reason: 'choice' });
    for (const e of opt?.effects ?? []) r.applyEffect(e, { flowId: flow.id, nodeId: p.nodeId });
    const ph = r.state.phase;
    if (ph.k !== 'node') throw new EngineError('状态不一致：选择时不在节点中');
    r.goto(ph, opt ? opt.next : (n.timeout?.next ?? 'end'));
  } else {
    // 其余等待类型由模块声明（见 PendingMap）
    const { kind } = p as { kind: PendingKind };
    const handler = project.pendingHandlers.get(kind);
    if (!handler) throw new EngineError(`没有模块能处理等待类型 ${kind}`);
    handler(r, p as Pending, action);
  }

  r.state.actionCount += 1;
  drive(r);
  assertInvariants(r);
  return result(r);
}

/**
 * 超时后走哪里：当作选的那一项可选就选它（返回下标）；否则有超时出口走出口（返回 -1）；
 * 都不行（检查会报错的写法）选第一个可选的，并记一条诊断。
 */
function timeoutPick(r: Run, n: ChoiceNode, visible: readonly number[], where: { flowId: string; nodeId: string }): number {
  const want = n.timeout?.option;
  if (want !== undefined && visible.includes(want - 1)) return want - 1;
  if (n.timeout?.next !== undefined) return -1;
  const first = visible[0] ?? 0;
  r.diag(
    'timeout_no_way',
    want === undefined ? '限时选择没有设置超时后怎么走，当作选了第一个选项' : `超时后要选的第 ${want} 项不可选，也没有超时出口，当作选了第一个选项`,
    where,
  );
  return first;
}

/** 从头重放：同样的种子与动作序列必得同样的结果 */
export function replay(project: Project, opts: NewGameOptions, actions: readonly Action[]): StepResult {
  let res = newGame(project, opts);
  for (const a of actions) res = step(project, res.state, a);
  return res;
}

function drive(r: Run): void {
  const start = r.now();
  for (let guard = 0; !r.state.pending; guard++) {
    if (guard > MAX_INTERNAL_STEPS) throw new EngineError('一次推进中执行步骤过多，疑似死循环');
    for (const m of r.project.modules) {
      const stalled = m.hooks.stalled?.(r, start);
      if (stalled) throw new EngineError(stalled);
    }
    const ph = r.state.phase;
    switch (ph.k) {
      case 'idle':
        if (r.project.driver) r.project.driver(r);
        else {
          // 没有驱动模块：开局剧情图播完就收尾
          if (r.state.run.status === 'active') r.requestClose(null, null);
          r.state.phase = { k: 'closing' };
        }
        break;
      case 'node': {
        const node = r.mustNode(r.mustFlow(ph.flowId), ph.nodeId);
        const behavior = r.project.nodes.get(node.type);
        if (!behavior) throw new ContentError(`未知节点类型：${node.type}`);
        behavior.run(r, node, ph);
        break;
      }
      case 'closing':
        if (!r.project.closer || r.project.closer.step(r) === 'done') {
          r.state.run.status = 'finished';
          r.state.phase = { k: 'finished' };
          r.emit({ t: 'checkpoint', reason: 'finale' });
          r.state.pending = { kind: 'finished' };
        }
        break;
      case 'finished':
        r.state.pending = { kind: 'finished' };
        break;
    }
  }
}
