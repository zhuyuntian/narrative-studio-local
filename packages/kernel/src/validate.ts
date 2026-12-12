/**
 * 工程静态校验：引用完整性、表达式、节点图、可玩性。内核做通用部分，各模块通过 validate 钩子补充。
 * 纯函数。
 */
import { exprRefs, parseExpr, type ExprNode } from './expr.ts';
import { findEndlessLoops } from './loops.ts';
import type { Project } from './project.ts';
import type { Effect, Flow, Line, ProjectBundle, Step } from './schema.ts';
import { COMMON_OWNER } from './types.ts';

export type Severity = 'error' | 'warning';

export interface Location {
  file: string;
  line?: number;
}

export interface Issue {
  severity: Severity;
  message: string;
  /** 例如 "剧情图 lin_d1_earphone / 节点 n2" */
  where: string;
  loc?: Location;
}

export type Locator = (kind: string, id: string) => Location | undefined;

const PLACEHOLDER_TEXT = /TODO|待补充|xxx/i;

export interface Validator {
  project: Project;
  bundle: ProjectBundle;
  add(severity: Severity, kind: string, id: string, where: string, message: string): void;
  /** self 为角色 id 时，条件里可以直接写角色字段 */
  expr(src: string | undefined, kind: string, id: string, where: string, self?: string): void;
  effect(effect: Effect, kind: string, id: string, where: string): void;
  steps(steps: Step[], kind: string, id: string, where: string): void;
  asset(asset: string, kind: string, id: string, where: string): void;
  text(text: string, kind: string, id: string, where: string): void;
  isCharacter(id: string): boolean;
  /** 效果目标不可修改时返回原因 */
  targetProblem(target: string): string | null;
  /** 被模块直接引用的剧情图 */
  referencedFlows: Set<string>;
}

export function validateProject(project: Project, locate: Locator = () => undefined): Issue[] {
  const issues: Issue[] = [];
  const { bundle } = project;

  const add: Validator['add'] = (severity, kind, id, where, message) => {
    const loc = locate(kind, id);
    issues.push({ severity, message, where, ...(loc ? { loc } : {}) });
  };
  const isCharacter = (id: string) => project.characterById.has(id);

  // ---------- 表达式 ----------
  const checkVar = (path: string[], self: string | undefined): string | null => {
    const [head, ...rest] = path;
    if (head === undefined) return '空变量';
    const joined = path.join('.');
    const member = (name: string, single: boolean) =>
      (single && project.fields.has(name)) || project.characterVariables.has(name);
    if (rest.length === 0) {
      if (project.globals.has(head)) return null;
      if (member(head, true)) return self ? null : `"${head}" 只能在角色自己的条件里直接使用，请写成 <角色id>.${head}`;
    }
    if (self && rest.length > 0 && project.characterVariables.has(joined)) {
      return project.variables.has(`${self}.${joined}`) ? null : `${self} 没有属性 ${joined}`;
    }
    if (isCharacter(head) && rest.length > 0) {
      const name = rest.join('.');
      if ((rest.length === 1 && project.fields.has(name)) || project.variables.has(joined)) return null;
      return `未知的角色属性 ${joined}`;
    }
    return project.variables.has(joined) ? null : `未知变量 ${joined}`;
  };

  const checkCall = (path: string[], args: ExprNode[]): { severity: Severity; text: string } | null => {
    const name = path.join('.');
    const strArg = args[0]?.k === 'str' ? args[0].v : null;
    const needString =
      args.length === 1 && strArg !== null
        ? null
        : { severity: 'error' as const, text: `${name}() 需要一个字符串参数` };
    if (name === 'flag') return needString;
    if (name === 'chance') {
      return args.length === 1 && args[0]?.k === 'num'
        ? null
        : { severity: 'error', text: 'chance() 需要一个数字参数' };
    }
    if (name === 'seen') {
      if (needString || strArg === null) return needString;
      return project.flowById.has(strArg)
        ? null
        : { severity: 'warning', text: `seen('${strArg}') 引用了不存在的剧情图` };
    }
    if (path.length === 2 && path[1] === 'flag' && path[0] && isCharacter(path[0])) return needString;
    return { severity: 'error', text: `未知函数 ${name}()` };
  };

  const literalProblems = (ast: ExprNode): string[] => {
    const out: string[] = [];
    const walk = (n: ExprNode): void => {
      if (n.k === 'bin') {
        if (n.op === '==' || n.op === '!=') {
          const pair =
            n.l.k === 'var' && n.r.k === 'str'
              ? ([n.l.path, n.r.v] as const)
              : n.r.k === 'var' && n.l.k === 'str'
                ? ([n.r.path, n.l.v] as const)
                : null;
          if (pair) {
            const [path, literal] = pair;
            const last = path[path.length - 1] ?? '';
            const target =
              path.length === 1 ? (project.globals.get(last) ?? project.fields.get(last)) : project.fields.get(last);
            const msg = target?.literal?.(literal);
            if (msg) out.push(msg);
          }
        }
        walk(n.l);
        walk(n.r);
      } else if (n.k === 'not' || n.k === 'neg') walk(n.e);
      else if (n.k === 'call') n.args.forEach(walk);
    };
    walk(ast);
    return out;
  };

  const expr: Validator['expr'] = (src, kind, id, where, self) => {
    if (src === undefined) return;
    let ast: ExprNode;
    try {
      ast = parseExpr(src);
    } catch (e) {
      add('error', kind, id, where, `条件表达式无法解析 "${src}"：${(e as Error).message}`);
      return;
    }
    const owner = self && self !== COMMON_OWNER && isCharacter(self) ? self : undefined;
    const { vars, calls } = exprRefs(ast);
    for (const path of vars) {
      const msg = checkVar(path, owner);
      if (msg) add('error', kind, id, where, `${msg}（表达式 "${src}"）`);
    }
    for (const call of calls) {
      const msg = checkCall(call.path, call.args);
      if (msg) add(msg.severity, kind, id, where, `${msg.text}（表达式 "${src}"）`);
    }
    for (const msg of literalProblems(ast)) add('warning', kind, id, where, `${msg}（表达式 "${src}"）`);
  };

  // ---------- 效果 / 素材 / 文本 ----------
  const asset: Validator['asset'] = (a, kind, id, where) => {
    if (!project.assetIds.has(a)) add('error', kind, id, where, `素材 ${a} 未在素材清单登记`);
  };
  const text: Validator['text'] = (t, kind, id, where) => {
    if (PLACEHOLDER_TEXT.test(t)) add('warning', kind, id, where, `文本里有占位内容："${t.slice(0, 30)}"`);
  };
  const line = (l: Line, kind: string, id: string, where: string) => {
    text(l.text, kind, id, where);
    if (l.voice !== undefined) asset(l.voice, kind, id, where);
    const c = project.characterById.get(l.who);
    if (c?.portraits && (l.face || l.outfit)) {
      const outfit = l.outfit ?? Object.keys(c.portraits.map)[0] ?? '';
      const face = l.face ?? 'neutral';
      if (!c.portraits.map[outfit]?.[face])
        add('warning', kind, id, where, `${c.id} 没有立绘 ${outfit}/${face}，将使用默认立绘`);
    }
  };

  const v: Validator = {
    project,
    bundle,
    add,
    expr,
    asset,
    text,
    isCharacter,
    referencedFlows: new Set(project.modules.flatMap((m) => m.hooks.references?.() ?? [])),
    targetProblem: (target) => (project.variables.has(target) ? null : `无法修改的目标 ${target}（没有声明这个变量）`),
    effect(e, kind, id, where) {
      const key = Object.keys(e).find((k) => e[k] !== undefined) ?? '';
      project.effects.get(key)?.check?.(v, e[key], kind, id, where);
    },
    steps(steps, kind, id, where) {
      let endsOnSilentVideo = false;
      steps.forEach((st, i) => {
        const w = `${where} / 第 ${i + 1} 步`;
        if (st.video !== undefined) {
          const video = typeof st.video === 'string' ? { id: st.video } : st.video;
          asset(video.id, kind, id, w);
          if ('caption' in video && video.caption) line(video.caption, kind, id, w);
          endsOnSilentVideo = !('caption' in video && video.caption);
          return;
        }
        if (st.image !== undefined) asset(st.image, kind, id, w);
        if (st.bg !== undefined) asset(st.bg, kind, id, w);
        if (st.bgm !== undefined && st.bgm !== 'stop') asset(st.bgm, kind, id, w);
        if (st.sfx !== undefined) asset(st.sfx, kind, id, w);
        if (st.line !== undefined) line(st.line, kind, id, w);
        if (st.narration !== undefined) text(st.narration, kind, id, w);
        if (st.effect !== undefined) v.effect(st.effect, kind, id, w);
        if (st.line !== undefined || st.narration !== undefined) endsOnSilentVideo = false;
      });
      if (endsOnSilentVideo)
        add('warning', kind, id, where, '最后一段视频后没有对白、旁白或字幕，视频加载失败时玩家看不到剧情');
    },
  };

  // ---------- 角色 ----------
  for (const c of project.characters) {
    if (!c.portraits) continue;
    const w = `角色 ${c.id} / 立绘`;
    asset(c.portraits.default, 'character', c.id, w);
    for (const faces of Object.values(c.portraits.map))
      for (const a of Object.values(faces)) asset(a, 'character', c.id, w);
  }

  // ---------- 剧情图 ----------
  /** 剧情图 id → 从它的可达节点能进入的其他剧情图 */
  const edges = new Map<string, string[]>();
  const checkFlow = (f: Flow): boolean => {
    const w = `剧情图 ${f.id}`;
    let hasEnd = false;
    if (f.owner !== COMMON_OWNER && !isCharacter(f.owner))
      add('error', 'flow', f.id, w, `owner 应为角色 id 或 common：${f.owner}`);
    if (!f.nodes[f.start]) add('error', 'flow', f.id, w, `入口节点 ${f.start} 不存在`);
    const nexts = (nid: string) => {
      const n = f.nodes[nid];
      return n ? (project.nodes.get(n.type)?.next(n) ?? []) : [];
    };
    for (const [nid, n] of Object.entries(f.nodes)) {
      const nw = `${w} / 节点 ${nid}`;
      if (nid === 'end') add('error', 'flow', f.id, nw, '"end" 是保留字，不能作为节点名');
      for (const nx of nexts(nid))
        if (nx !== 'end' && !f.nodes[nx]) add('error', 'flow', f.id, nw, `跳转目标 ${nx} 不存在`);
      if (n.type === 'end') hasEnd = true;
      for (const target of project.nodes.get(n.type)?.flows?.(n) ?? []) {
        const to = project.flowById.get(target);
        if (!to) add('error', 'flow', f.id, nw, `目标剧情图 ${target} 不存在`);
        else if (to.status !== 'ready' && f.status === 'ready')
          add('error', 'flow', f.id, nw, `目标剧情图 ${target} 还是草稿`);
      }
      project.nodes.get(n.type)?.check?.(v, n, f, nw);
    }
    const seen = new Set<string>();
    const stack = [f.start];
    while (stack.length) {
      const id = stack.pop();
      if (id === undefined || id === 'end' || seen.has(id)) continue;
      seen.add(id);
      stack.push(...nexts(id));
    }
    for (const nid of Object.keys(f.nodes)) {
      if (!seen.has(nid)) add('warning', 'flow', f.id, `${w} / 节点 ${nid}`, '节点不可达');
    }
    edges.set(
      f.id,
      [...seen].flatMap((nid) => {
        const n = f.nodes[nid];
        return n ? (project.nodes.get(n.type)?.flows?.(n) ?? []) : [];
      }),
    );
    return hasEnd && f.status === 'ready';
  };

  let canClose = project.modules.some((m) => m.hooks.canClose?.() === true);
  for (const f of project.flows) canClose = checkFlow(f) || canClose;

  const entry = bundle.manifest.entry;
  if (entry && !project.flowById.has(entry))
    add('error', 'project', 'project', 'project', `entry 引用了不存在的剧情图 ${entry}`);
  if (!project.driver) {
    if (!entry) add('error', 'project', 'project', 'project', '没有模块驱动流程时必须写 entry（开局剧情图）');
  } else if (!canClose) {
    add('error', 'project', 'project', '终局', '没有任何结束节点，也没有天数上限，周目永远无法结束');
  }

  // ---------- 章与小节 ----------
  const chapterIds = new Set<string>();
  const sectionOf = new Map<string, string>();
  for (const ch of bundle.manifest.chapters ?? []) {
    const where = `章 ${ch.title}（${ch.id}）`;
    if (chapterIds.has(ch.id)) add('error', 'project', 'project', where, `章的标识 ${ch.id} 重复`);
    chapterIds.add(ch.id);
    for (const s of ch.sections) {
      if (!project.flowById.has(s)) add('warning', 'project', 'project', where, `小节 ${s} 不存在（没有这张剧情图）`);
      const other = sectionOf.get(s);
      if (other !== undefined)
        add('warning', 'project', 'project', where, `剧情图 ${s} 同时出现在 ${other} 和 ${ch.id} 两章里`);
      else sectionOf.set(s, ch.id);
    }
  }

  // ---------- 剧情图之间 ----------
  const reached = new Set<string>();
  const queue = [
    ...(entry ? [entry] : []),
    ...v.referencedFlows,
    ...project.modules.flatMap((m) => m.hooks.roots?.() ?? []),
  ];
  while (queue.length) {
    const id = queue.pop();
    if (id === undefined || reached.has(id) || project.flowById.get(id)?.status !== 'ready') continue;
    reached.add(id);
    queue.push(...(edges.get(id) ?? []));
  }
  for (const f of project.flows) {
    if (f.status !== 'ready' || reached.has(f.id)) continue;
    add(
      'warning',
      'flow',
      f.id,
      `剧情图 ${f.id}`,
      '永远走不到：不是开局剧情图，没有可到达的跳转或调用指向它，也没有模块会启动它',
    );
  }
  for (const loop of findEndlessLoops(project)) {
    const [flowId = ''] = loop[0]?.split('/') ?? [];
    add('error', 'flow', flowId, `剧情图 ${flowId}`, `没有停顿也没有条件的循环，运行到这里会卡死：${loop.join(' → ')}`);
  }

  for (const m of project.modules) m.hooks.validate?.(v);
  return issues;
}

/** 有任何 error 级问题时返回 true */
export const hasErrors = (issues: readonly Issue[]) => issues.some((i) => i.severity === 'error');
