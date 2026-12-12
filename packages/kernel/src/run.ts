/**
 * 一次推进的执行上下文：可变的状态草稿 + 本次产生的命令与诊断。内核和模块都通过它改状态。
 */
import { ContentError } from './errors.ts';
import { testCondition } from './eval.ts';
import type { Project } from './project.ts';
import type { Effect, Flow, GameNode, Line, Step } from './schema.ts';
import {
  COMMON_OWNER,
  MAX_CALL_DEPTH,
  ORIGIN_CLOSING,
  type Command,
  type Diagnostic,
  type GameState,
  type LineView,
  type NodeCursor,
  type Where,
} from './types.ts';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class Run {
  project: Project;
  state: GameState;
  commands: Command[] = [];
  diagnostics: Diagnostic[] = [];

  constructor(project: Project, state: GameState) {
    this.project = project;
    this.state = state;
  }

  /** 在状态副本上做试算（chance() 等不污染原状态） */
  fork(): Run {
    return new Run(this.project, clone(this.state));
  }

  emit(command: Command): void {
    this.commands.push(command);
  }

  diag(code: string, message: string, where: Where = {}): void {
    this.diagnostics.push({ code, message, ...where });
  }

  now(): number {
    return this.project.clock?.(this.state) ?? 0;
  }

  test(src: string | undefined, self?: string): boolean {
    return testCondition(src, { run: this, self });
  }

  moduleState<T>(moduleId: string): T {
    const s = this.state.modules[moduleId];
    if (s === undefined) throw new ContentError(`模块 ${moduleId} 没有状态`);
    return s as T;
  }

  // ---------- 变量 ----------
  read(key: string): number {
    const decl = this.project.variables.get(key);
    if (!decl) throw new ContentError(`未声明的变量：${key}`);
    return this.state.vars[key] ?? decl.initial;
  }

  /** 直接写入，不限幅；调用方随后须调用 normalize() */
  writeRaw(key: string, value: number): void {
    if (!this.project.variables.has(key)) throw new ContentError(`无法修改的目标：${key}`);
    this.state.vars[key] = value;
  }

  /** 把所有变量限制在声明范围内，并应用模块收紧的上下限 */
  normalize(): void {
    for (const decl of this.project.variables.values()) {
      let range = { min: decl.min, max: decl.max };
      for (const m of this.project.modules) range = m.hooks.limit?.(this, decl.key, range) ?? range;
      this.state.vars[decl.key] = clamp(this.state.vars[decl.key] ?? decl.initial, range.min, range.max);
    }
  }

  /** 修改变量并限幅；实际有变化时通知界面 */
  change(key: string, next: (before: number) => number): void {
    const before = this.read(key);
    this.writeRaw(key, next(before));
    this.normalize();
    const after = this.read(key);
    if (after !== before) this.emit({ t: 'varChange', target: key, delta: after - before, value: after });
  }

  applyEffect(effect: Effect, where: Where = {}): void {
    const key = Object.keys(effect).find((k) => effect[k] !== undefined);
    const behavior = key ? this.project.effects.get(key) : undefined;
    if (!key || !behavior) throw new ContentError(`未知效果：${JSON.stringify(effect)}`);
    behavior.apply(this, effect[key], where);
  }

  // ---------- 剧情图 ----------
  mustFlow(id: string): Flow {
    const f = this.project.flowById.get(id);
    if (!f) throw new ContentError(`剧情图不存在：${id}`);
    return f;
  }

  mustNode(flow: Flow, id: string): GameNode {
    const n = flow.nodes[id];
    if (!n) throw new ContentError(`剧情图 ${flow.id} 缺少节点 ${id}`);
    return n;
  }

  startFlow(flow: Flow, origin: string): void {
    for (const m of this.project.modules) m.hooks.flowStart?.(this, flow);
    const seen = this.state.visits[flow.id];
    this.state.visits[flow.id] = { count: (seen?.count ?? 0) + 1, stamp: this.now() };
    this.emit({ t: 'flowBegin', flowId: flow.id, owner: flow.owner, kind: flow.kind });
    this.state.phase = { k: 'node', flowId: flow.id, nodeId: flow.start, stepIndex: 0, origin };
  }

  /** 调用另一张剧情图，播完后回到 next */
  callFlow(at: Pick<NodeCursor, 'flowId' | 'origin'>, target: string, next: string): void {
    const flow = this.mustFlow(target);
    const stack = (this.state.callStack ??= []);
    if (stack.length >= MAX_CALL_DEPTH) {
      throw new ContentError(`调用嵌套超过 ${MAX_CALL_DEPTH} 层（${at.flowId} → ${target}），请检查是否循环调用`);
    }
    stack.push({ flowId: at.flowId, next, origin: at.origin });
    this.startFlow(flow, at.origin);
  }

  endFlow(origin: string): void {
    const frame = this.state.callStack?.pop();
    if (frame) {
      if (!this.state.callStack?.length) delete this.state.callStack;
      if (frame.next !== 'end') this.emit({ t: 'flowResume', flowId: frame.flowId });
      return this.goto(frame, frame.next);
    }
    if (origin === ORIGIN_CLOSING) {
      this.state.phase = { k: 'closing' };
      this.project.closer?.onFlowEnd(this);
      return;
    }
    this.state.phase = { k: 'idle' };
    this.project.origins.get(origin)?.(this);
  }

  goto(at: Pick<NodeCursor, 'flowId' | 'origin'>, next: string): void {
    if (next === 'end') return this.endFlow(at.origin);
    this.state.phase = { k: 'node', flowId: at.flowId, nodeId: next, stepIndex: 0, origin: at.origin };
  }

  /** 结束日常流程，进入收尾 */
  requestClose(locked: string | null, trigger: string | null): void {
    this.state.run.status = 'closing';
    delete this.state.callStack;
    for (const m of this.project.modules) m.hooks.close?.(this);
    this.project.closer?.begin(this, { locked, trigger });
    this.emit({ t: 'checkpoint', reason: 'finale' });
  }

  /** 执行步骤；遇到需要玩家点击的步骤就暂停。全部执行完返回 true */
  runSteps(at: NodeCursor, steps: readonly Step[]): boolean {
    for (let i = at.stepIndex; i < steps.length; i++) {
      const st = steps[i];
      if (!st) continue;
      if (this.execStep(st, at)) {
        this.state.phase = { ...at, stepIndex: i + 1 };
        this.state.pending = { kind: 'advance' };
        return false;
      }
    }
    return true;
  }

  /** 返回 true 表示需要等待玩家 */
  private execStep(st: Step, at: NodeCursor): boolean {
    if (st.video !== undefined) {
      const v = typeof st.video === 'string' ? { id: st.video } : st.video;
      this.emit({
        t: 'playVideo',
        asset: v.id,
        skippable: 'skippable' in v ? (v.skippable ?? true) : true,
        ...('caption' in v && v.caption ? { caption: this.lineView(v.caption) } : {}),
      });
      return true;
    }
    if (st.line !== undefined) {
      this.emit({ t: 'showLine', line: this.lineView(st.line) });
      return true;
    }
    if (st.narration !== undefined) {
      this.emit({ t: 'narration', text: st.narration });
      return true;
    }
    if (st.wait !== undefined) {
      this.emit({ t: 'wait', seconds: st.wait });
      return true;
    }
    if (st.image !== undefined) this.emit({ t: 'showImage', asset: st.image });
    else if (st.bg !== undefined) this.emit({ t: 'setBackground', asset: st.bg });
    else if (st.bgm !== undefined) this.emit({ t: 'playBgm', asset: st.bgm === 'stop' ? null : st.bgm });
    else if (st.sfx !== undefined) this.emit({ t: 'playSfx', asset: st.sfx });
    else if (st.effect !== undefined) this.applyEffect(st.effect, { flowId: at.flowId, nodeId: at.nodeId });
    return false;
  }

  private lineView(line: Line): LineView {
    const c = line.who === COMMON_OWNER ? undefined : this.project.characterById.get(line.who);
    const view: LineView = { who: line.who, speaker: c ? c.name : line.who, text: line.text };
    if (line.face !== undefined) view.face = line.face;
    if (line.outfit !== undefined) view.outfit = line.outfit;
    if (line.voice !== undefined) view.voice = line.voice;
    if (c?.portraits) {
      const outfit = line.outfit ?? Object.keys(c.portraits.map)[0] ?? '';
      view.portrait = c.portraits.map[outfit]?.[line.face ?? 'neutral'] ?? c.portraits.default;
    }
    return view;
  }
}
