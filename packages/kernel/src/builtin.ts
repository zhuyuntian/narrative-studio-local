/**
 * 内核自带的节点与效果，按和玩法模块相同的接口实现。
 */
import { z } from 'zod';
import { builtinEditor } from './builtin-editor.ts';
import { ContentError } from './errors.ts';
import type { ModuleDef, NodeBehavior } from './module.ts';
import { Expr, Id, NodeRef, ScalarSchema, type Effect, type SchemaKit, type Step } from './schema.ts';
import { COMMON_OWNER, DEFAULT_CHOICE_SECONDS, ORIGIN_CLOSING } from './types.ts';
import type { Validator } from './validate.ts';

interface SceneNode {
  type: 'scene';
  steps: Step[];
  next: string;
}
export interface ChoiceOption {
  text: string;
  when?: string;
  effects?: Effect[];
  next: string;
}
/** 限时选择超时后：option 当作选了第几项（从 1 数）；next 单独的超时出口（option 那一项不可选时也走这里） */
export interface ChoiceTimeout {
  option?: number;
  next?: string;
}
export interface ChoiceNode {
  type: 'choice';
  prompt?: string;
  idleVideo?: string;
  /** 进入选择时先播一遍的视频；选项在 appearAt 秒时出现（不填则播完时） */
  video?: string;
  appearAt?: number;
  /** 限时：秒数，或 true 用工程默认秒数 */
  timed?: number | true;
  timeout?: ChoiceTimeout;
  options: ChoiceOption[];
}

/** 限时选择的秒数；不限时为 undefined */
export function choiceSeconds(node: ChoiceNode, projectDefault: number | undefined): number | undefined {
  if (node.timed === undefined) return undefined;
  return node.timed === true ? (projectDefault ?? DEFAULT_CHOICE_SECONDS) : node.timed;
}
interface EffectNode {
  type: 'effect';
  effects: Effect[];
  next: string;
}
interface JumpNode {
  type: 'jump';
  to: string;
}
interface CallNode {
  type: 'call';
  flow: string;
  next: string;
}
interface BranchNode {
  type: 'branch';
  cases: { when: string; next: string }[];
  else: string;
}
export interface EndNode {
  type: 'end';
  /** 锁定的结果 id，由收尾模块解释 */
  ending?: string;
  steps?: Step[];
}

const scene: NodeBehavior = {
  run(run, node, at) {
    const n = node as unknown as SceneNode;
    if (run.runSteps(at, n.steps)) run.goto(at, n.next);
  },
  next: (node) => [(node as unknown as SceneNode).next],
  auto(node) {
    const n = node as unknown as SceneNode;
    const waits = n.steps.some(
      (s) => s.video !== undefined || s.line !== undefined || s.narration !== undefined || s.wait !== undefined,
    );
    return waits ? null : { kind: 'next', next: n.next };
  },
  check(v, node, flow, where) {
    v.steps((node as unknown as SceneNode).steps, 'flow', flow.id, where);
  },
};

const choice: NodeBehavior = {
  run(run, node, at) {
    const n = node as unknown as ChoiceNode;
    const flow = run.mustFlow(at.flowId);
    const visible = n.options.flatMap((o, i) => (run.test(o.when, flow.owner) ? [i] : []));
    if (!visible.length) {
      run.diag('no_visible_options', '所有选项都不满足条件，剧情图提前结束', { flowId: at.flowId, nodeId: at.nodeId });
      return run.endFlow(at.origin);
    }
    const passed = run.state.choices.filter((x) => x.flowId === at.flowId && x.nodeId === at.nodeId).length;
    const point = `${at.flowId}/${at.nodeId}#${passed + 1}`;
    const timer = choiceSeconds(n, run.project.bundle.manifest.choiceSeconds);
    run.emit({
      t: 'showChoices',
      point,
      ...(n.prompt !== undefined ? { prompt: n.prompt } : {}),
      ...(n.idleVideo !== undefined ? { idleVideo: n.idleVideo } : {}),
      ...(n.video !== undefined ? { video: n.video } : {}),
      ...(n.video !== undefined && n.appearAt !== undefined ? { appearAt: n.appearAt } : {}),
      ...(timer !== undefined ? { timer } : {}),
      options: visible.map((i) => ({ index: i, text: n.options[i]?.text ?? '' })),
    });
    run.state.pending = {
      kind: 'choice',
      point,
      flowId: at.flowId,
      nodeId: at.nodeId,
      visible,
      ...(timer !== undefined ? { timer } : {}),
    };
  },
  next: (node) => {
    const n = node as unknown as ChoiceNode;
    return [...n.options.map((o) => o.next), ...(n.timeout?.next !== undefined ? [n.timeout.next] : [])];
  },
  check(v, node, flow, where) {
    const n = node as unknown as ChoiceNode;
    if (n.idleVideo) v.asset(n.idleVideo, 'flow', flow.id, where);
    if (n.video) v.asset(n.video, 'flow', flow.id, where);
    checkTimed(v, n, flow.id, where);
    const texts = new Set<string>();
    for (const o of n.options) {
      v.expr(o.when, 'flow', flow.id, where, flow.owner);
      (o.effects ?? []).forEach((e) => v.effect(e, 'flow', flow.id, where));
      v.text(o.text, 'flow', flow.id, where);
      if (texts.has(o.text)) v.add('warning', 'flow', flow.id, where, `选项文本重复："${o.text}"`);
      texts.add(o.text);
    }
    if (n.options.every((o) => o.when !== undefined)) {
      v.add('warning', 'flow', flow.id, where, '所有选项都有条件，可能出现没有选项可选的情况');
    }
  },
};

/** 限时与超时的写法是否说得通 */
function checkTimed(v: Validator, n: ChoiceNode, flowId: string, where: string): void {
  const add = (severity: 'error' | 'warning', msg: string) => v.add(severity, 'flow', flowId, where, msg);
  if (n.appearAt !== undefined && !n.video) add('warning', '设置了"在视频第几秒出现"，但这个选项节点上没有视频，不起作用');
  const t = n.timeout;
  if (n.timed === undefined) {
    if (t) add('warning', '设置了超时后怎么走，但没有打开限时，不起作用');
    return;
  }
  if (!t || (t.option === undefined && t.next === undefined)) {
    add('error', '限时选择要设置超时后怎么走：当作选了某一项，或接一个超时出口');
    return;
  }
  if (t.option === undefined) return;
  const opt = n.options[t.option - 1];
  if (!opt) add('error', `超时后当作选第 ${t.option} 项，但只有 ${n.options.length} 个选项`);
  else if (opt.when !== undefined && t.next === undefined)
    add('error', `超时后当作选第 ${t.option} 项，但这一项有出现条件；条件不满足时没有路可走，请再接一个超时出口`);
}

const effect: NodeBehavior = {
  run(run, node, at) {
    const n = node as unknown as EffectNode;
    for (const e of n.effects) run.applyEffect(e, { flowId: at.flowId, nodeId: at.nodeId });
    run.goto(at, n.next);
  },
  next: (node) => [(node as unknown as EffectNode).next],
  auto: (node) => ({ kind: 'next', next: (node as unknown as EffectNode).next }),
  check(v, node, flow, where) {
    (node as unknown as EffectNode).effects.forEach((e) => v.effect(e, 'flow', flow.id, where));
  },
};

const branch: NodeBehavior = {
  run(run, node, at) {
    const n = node as unknown as BranchNode;
    const owner = run.mustFlow(at.flowId).owner;
    const hit = n.cases.find((c) => run.test(c.when, owner));
    run.goto(at, hit ? hit.next : n.else);
  },
  next: (node) => {
    const n = node as unknown as BranchNode;
    return [...n.cases.map((c) => c.next), n.else];
  },
  check(v, node, flow, where) {
    (node as unknown as BranchNode).cases.forEach((c) => v.expr(c.when, 'flow', flow.id, where, flow.owner));
  },
};

/** 离开当前剧情图，不返回（若当前在被调用的图里，目标播完后回到最初的调用方） */
const jump: NodeBehavior = {
  run(run, node, at) {
    run.startFlow(run.mustFlow((node as unknown as JumpNode).to), at.origin);
  },
  next: () => [],
  flows: (node) => [(node as unknown as JumpNode).to],
  auto: (node) => ({ kind: 'jump', flow: (node as unknown as JumpNode).to }),
};

const call: NodeBehavior = {
  run(run, node, at) {
    const n = node as unknown as CallNode;
    run.callFlow(at, n.flow, n.next);
  },
  next: (node) => [(node as unknown as CallNode).next],
  flows: (node) => [(node as unknown as CallNode).flow],
  auto: (node) => {
    const n = node as unknown as CallNode;
    return { kind: 'call', flow: n.flow, next: n.next };
  },
};

const end: NodeBehavior = {
  run(run, node, at) {
    const n = node as unknown as EndNode;
    if (at.origin === ORIGIN_CLOSING) {
      run.diag('end_in_ending_scene', '结局场景里不应出现 type: end，已忽略', { flowId: at.flowId, nodeId: at.nodeId });
      return run.endFlow(at.origin);
    }
    if (run.state.run.status === 'active') {
      const owner = run.mustFlow(at.flowId).owner;
      run.requestClose(n.ending ?? null, owner === COMMON_OWNER ? null : owner);
    }
    if (run.runSteps(at, n.steps ?? [])) run.state.phase = { k: 'closing' };
  },
  next: () => [],
  check(v, node, flow, where) {
    const n = node as unknown as EndNode;
    if (n.steps) v.steps(n.steps, 'flow', flow.id, where);
  },
};

const TargetValue = z.object({ target: z.string(), value: z.number() }).strict();
type TargetValue = z.infer<typeof TargetValue>;
const FlagSpec = z.object({ name: z.string().min(1), value: ScalarSchema }).strict();
type FlagSpec = z.infer<typeof FlagSpec>;

export const builtinModule: ModuleDef = {
  id: 'kernel',
  editor: builtinEditor,
  effects: { add: TargetValue, set: TargetValue, flag: FlagSpec },
  nodes: (kit: SchemaKit) => ({
    scene: z.object({ type: z.literal('scene'), steps: z.array(kit.step).min(1), next: NodeRef }).strict(),
    choice: z
      .object({
        type: z.literal('choice'),
        prompt: z.string().optional(),
        idleVideo: Id.optional(),
        video: Id.optional(),
        appearAt: z.number().nonnegative().optional(),
        timed: z.union([z.number().positive(), z.literal(true)]).optional(),
        timeout: z
          .object({ option: z.number().int().positive().optional(), next: NodeRef.optional() })
          .strict()
          .optional(),
        options: z
          .array(
            z
              .object({
                text: z.string().min(1),
                when: Expr.optional(),
                effects: z.array(kit.effect).optional(),
                next: NodeRef,
              })
              .strict(),
          )
          .min(1),
      })
      .strict(),
    effect: z.object({ type: z.literal('effect'), effects: z.array(kit.effect).min(1), next: NodeRef }).strict(),
    branch: z
      .object({
        type: z.literal('branch'),
        cases: z.array(z.object({ when: Expr, next: NodeRef }).strict()).min(1),
        else: NodeRef,
      })
      .strict(),
    end: z.object({ type: z.literal('end'), ending: Id.optional(), steps: z.array(kit.step).optional() }).strict(),
    jump: z.object({ type: z.literal('jump'), to: Id }).strict(),
    call: z.object({ type: z.literal('call'), flow: Id, next: NodeRef }).strict(),
  }),
  setup() {
    const checkTarget = (v: Validator, spec: unknown, kind: string, id: string, where: string) => {
      const msg = v.targetProblem((spec as TargetValue).target);
      if (msg) v.add('error', kind, id, where, msg);
    };
    return {
      nodes: { scene, choice, effect, branch, end, jump, call },
      effects: {
        add: {
          apply(run, spec) {
            const s = spec as TargetValue;
            run.change(s.target, (before) => before + s.value);
          },
          check: checkTarget,
        },
        set: {
          apply(run, spec) {
            const s = spec as TargetValue;
            run.change(s.target, () => s.value);
          },
          check: checkTarget,
        },
        flag: {
          apply(run, spec) {
            const { name, value } = spec as FlagSpec;
            const dot = name.indexOf('.');
            const owner = dot > 0 ? name.slice(0, dot) : '';
            const own = owner && run.project.characterById.has(owner);
            const scope = own ? owner : '';
            (run.state.flags[scope] ??= {})[own ? name.slice(dot + 1) : name] = value;
          },
          check(v, spec, kind, id, where) {
            const { name } = spec as FlagSpec;
            const dot = name.indexOf('.');
            if (dot > 0 && !v.isCharacter(name.slice(0, dot))) {
              v.add('warning', kind, id, where, `flag "${name}" 的前缀不是角色 id，将作为全局 flag 保存`);
            }
          },
        },
      },
      validate(v) {
        for (const c of v.project.characters) {
          if (c.id === COMMON_OWNER) throw new ContentError(`角色 id 不能用保留字 ${COMMON_OWNER}`);
        }
      },
    };
  },
};
