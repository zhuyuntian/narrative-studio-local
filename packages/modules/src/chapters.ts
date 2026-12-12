/**
 * 模块「章节」：章有先后（EDITOR_PLAN 第 11.3 节，决策 #40、#41）。
 * 章列表写在 project.yaml 的 chapters 里（每章的 sections 是小节，第一个是开头小节）。
 * - 跨章只能从上一章跳到下一章的开头小节，检查报错；
 * - 进入一章时发 chapterEnter（带上这一刻能带进新一局的状态，即"进章记录"），走完一章发 chapterClear；
 *   解锁记录和进章记录由播放端单独保存，不在一局的状态里；
 * - 设置"进入下一章时：带过去（默认）/ 清零"。
 */
import {
  carryOf,
  exprRefs,
  type Carry,
  type Effect,
  type Flow,
  type ModuleDef,
  type Run,
  type Step,
  type Validator,
} from '@studio/kernel';
import { z } from 'zod';
import { chaptersData } from './data-editors.ts';

declare module '@studio/kernel' {
  interface CommandMap {
    /** 进入一章：播放端解锁这一章，并把 carry 存为这一章的进章记录（后面各章的记录在走到时换成新的） */
    chapterEnter: { chapter: string; index: number; label: string; reset: boolean; carry: Carry };
    /** 走完一章；last 为 true 表示最后一章走到了结局（通关） */
    chapterClear: { chapter: string; index: number; label: string; last: boolean; next?: string };
  }
}

const Config = z
  .object({
    /** 进入下一章时：keep 带过去，reset 清零 */
    carry: z.enum(['keep', 'reset']).default('keep'),
  })
  .strict();

interface State {
  /** 正在玩的章 */
  current: string | null;
}

interface Place {
  chapter: string;
  index: number;
  /** 在章内是第几节（0 是开头小节） */
  section: number;
}

export interface ChaptersService {
  /** 剧情图在哪一章、第几节 */
  place(flowId: string): Place | undefined;
  /** 这一章的开头小节 */
  opening(chapterId: string): string | undefined;
  /** 进入下一章时清零 */
  resets: boolean;
}

const DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const cnNumber = (n: number): string => {
  if (n < 1 || n > 99 || !Number.isInteger(n)) return String(n);
  if (n < 10) return DIGITS[n] ?? String(n);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens === 1 ? '' : DIGITS[tens]}十${ones ? DIGITS[ones] : ''}`;
};

export const CHAPTERS = 'chapters';

export const chaptersModule: ModuleDef = {
  id: CHAPTERS,
  config: () => Config,
  editor: chaptersData,
  setup(ctx) {
    const config = Config.parse(ctx.config ?? {});
    const chapters = ctx.manifest.chapters ?? [];
    const term = ctx.manifest.terms ?? { chapter: '章', section: '节' };
    const nth = (i: number, t: string) => `第${cnNumber(i + 1)}${t}`;
    const label = (i: number) => `${nth(i, term.chapter)} ${chapters[i]?.title ?? ''}`.trim();
    const places = new Map<string, Place>();
    chapters.forEach((ch, index) =>
      ch.sections.forEach((id, section) => {
        if (!places.has(id)) places.set(id, { chapter: ch.id, index, section });
      }),
    );
    const indexOf = (id: string | null) => chapters.findIndex((c) => c.id === id);
    const state = (run: Run) => run.moduleState<State>(CHAPTERS);
    const resets = config.carry === 'reset';

    /** 清零：数值、开关、看过的剧情、其他模块的状态回到初始值 */
    const reset = (run: Run) => {
      run.state.vars = {};
      run.state.flags = {};
      run.state.visits = {};
      for (const m of run.project.modules) {
        if (m.id === CHAPTERS) continue;
        const s = m.hooks.initState?.();
        if (s !== undefined) run.state.modules[m.id] = s;
      }
      run.normalize();
    };

    const service: ChaptersService = {
      place: (id) => places.get(id),
      opening: (id) => chapters.find((c) => c.id === id)?.sections[0],
      resets,
    };

    return {
      service,
      initState: (): State => ({ current: null }),
      flowStart(run, flow) {
        const at = places.get(flow.id);
        const st = state(run);
        if (!at || at.chapter === st.current) return;
        const prev = indexOf(st.current);
        const where = { flowId: flow.id };
        if (at.section !== 0) {
          run.diag('chapter_middle', `从别处直接进入了${label(at.index)}的中间小节 ${flow.id}`, where);
        } else if (prev >= 0 && at.index !== prev + 1) {
          run.diag('chapter_order', `从${label(prev)}进入了${label(at.index)}，章的先后不对`, where);
        }
        if (prev >= 0 && at.index === prev + 1)
          run.emit({
            t: 'chapterClear',
            chapter: chapters[prev]?.id ?? '',
            index: prev,
            label: label(prev),
            last: false,
            next: label(at.index),
          });
        const doReset = resets && prev >= 0;
        if (doReset) reset(run);
        st.current = at.chapter;
        if (at.section === 0)
          run.emit({
            t: 'chapterEnter',
            chapter: at.chapter,
            index: at.index,
            label: label(at.index),
            reset: doReset,
            carry: carryOf(run.state, [CHAPTERS]),
          });
      },
      close(run) {
        const i = indexOf(state(run).current);
        if (i >= 0 && i === chapters.length - 1)
          run.emit({ t: 'chapterClear', chapter: chapters[i]?.id ?? '', index: i, label: label(i), last: true });
      },
      validate(v) {
        const where = '模块 chapters';
        if (!chapters.length) {
          v.add('warning', 'module', CHAPTERS, where, `启用了章节模块，但还没有${term.chapter}`);
          return;
        }
        const entry = ctx.manifest.entry;
        const first = chapters[0]?.sections[0];
        if (!first) v.add('error', 'project', 'project', label(0), `${label(0)}还没有${term.section}`);
        else if (entry !== first)
          v.add('error', 'project', 'project', '开局', `开局剧情图应当是${label(0)}的开头${term.section} ${first}`);
        chapters.forEach((c, i) => {
          if (i > 0 && !c.sections.length)
            v.add('error', 'project', 'project', label(i), `${label(i)}还没有${term.section}`);
        });
        checkCrossings(v, ctx.flows, places, label, term);
        if (resets) checkResetReads(v, ctx.flows, places, label, term);
      },
    };
  },
};

/** 跨章跳转：只能从上一章跳到下一章的开头小节 */
function checkCrossings(
  v: Validator,
  flows: readonly Flow[],
  places: ReadonlyMap<string, Place>,
  label: (i: number) => string,
  term: { chapter: string; section: string },
): void {
  for (const f of flows) {
    if (f.status !== 'ready') continue;
    const from = places.get(f.id);
    for (const [nid, node] of Object.entries(f.nodes)) {
      const targets = v.project.nodes.get(node.type)?.flows?.(node) ?? [];
      for (const t of targets) {
        const to = places.get(t);
        if (!to || to.chapter === from?.chapter) continue;
        const where = `剧情图 ${f.id} / 节点 ${nid}`;
        const add = (severity: 'error' | 'warning', msg: string) => v.add(severity, 'flow', f.id, where, msg);
        if (!from) {
          if (to.section !== 0) add('warning', `跳进了${label(to.index)}的中间${term.section} ${t}；进入一${term.chapter}应当从开头${term.section}进`);
          continue;
        }
        if (node.type === 'call') add('error', `不能调用别的${term.chapter}的${term.section} ${t}；进入下一${term.chapter}用跳转`);
        else if (to.index <= from.index) add('error', `跳回了前面的${label(to.index)}（${t}）；${term.chapter}只能往后走`);
        else if (to.index > from.index + 1) add('error', `跳过了${label(from.index + 1)}，直接到${label(to.index)}（${t}）`);
        else if (to.section !== 0) add('error', `只能进入${label(to.index)}的开头${term.section}，${t} 是第${cnNumber(to.section + 1)}${term.section}`);
      }
    }
  }
}

/** 选了清零时：条件里读的数值、开关、看过的剧情只在前面的章里改过，读到的总是初始值 */
function checkResetReads(
  v: Validator,
  flows: readonly Flow[],
  places: ReadonlyMap<string, Place>,
  label: (i: number) => string,
  term: { chapter: string; section: string },
): void {
  /** 每章改过的东西；未分章的剧情图（可能在任何一章里被调用）记在 -1 */
  const writes = new Map<number, Set<string>>();
  const mark = (i: number, key: string) => {
    let set = writes.get(i);
    if (!set) writes.set(i, (set = new Set()));
    set.add(key);
  };
  const effectKey = (e: Effect): string | null => {
    const spec = (e.add ?? e.set) as { target?: string } | undefined;
    if (spec?.target) return `var:${spec.target}`;
    const flag = e.flag as { name?: string } | undefined;
    return flag?.name ? `flag:${flag.name}` : null;
  };
  const stepsOf = (n: Record<string, unknown>): Step[] => [
    ...((n.steps as Step[] | undefined) ?? []),
  ];
  const effectsOf = (n: Record<string, unknown>): Effect[] => [
    ...stepsOf(n).flatMap((s) => (s.effect ? [s.effect] : [])),
    ...((n.effects as Effect[] | undefined) ?? []),
    ...((n.options as { effects?: Effect[] }[] | undefined) ?? []).flatMap((o) => o.effects ?? []),
  ];
  for (const f of flows) {
    const i = places.get(f.id)?.index ?? -1;
    mark(i, `seen:${f.id}`);
    for (const node of Object.values(f.nodes))
      for (const e of effectsOf(node as Record<string, unknown>)) {
        const key = effectKey(e);
        if (key) mark(i, key);
      }
  }
  const readsOf = (src: string, owner: string): string[] => {
    let ast;
    try {
      ast = v.project.expr(src);
    } catch {
      return [];
    }
    const { vars, calls } = exprRefs(ast);
    const keys = vars.map((p) => {
      const joined = p.join('.');
      if (owner !== 'common' && !v.project.variables.has(joined) && v.project.variables.has(`${owner}.${joined}`))
        return `var:${owner}.${joined}`;
      return `var:${joined}`;
    });
    for (const c of calls) {
      const arg = c.args[0]?.k === 'str' ? c.args[0].v : null;
      if (arg === null) continue;
      const name = c.path.join('.');
      if (name === 'flag') keys.push(`flag:${arg}`);
      else if (name === 'seen') keys.push(`seen:${arg}`);
      else if (c.path.length === 2 && c.path[1] === 'flag') keys.push(`flag:${c.path[0]}.${arg}`);
    }
    return keys;
  };
  const show = (key: string) => {
    const [kind, name] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    return kind === 'var' ? `数值 ${name}` : kind === 'flag' ? `开关 ${name}` : `"看过 ${name}"`;
  };
  for (const f of flows) {
    const at = places.get(f.id);
    if (!at || at.index === 0 || f.status !== 'ready') continue;
    const own = writes.get(at.index) ?? new Set();
    const loose = writes.get(-1) ?? new Set();
    for (const [nid, node] of Object.entries(f.nodes)) {
      const n = node as Record<string, unknown>;
      const conds = [
        ...((n.options as { when?: string }[] | undefined) ?? []).map((o) => o.when),
        ...((n.cases as { when?: string }[] | undefined) ?? []).map((c) => c.when),
      ].filter((x): x is string => typeof x === 'string');
      const reported = new Set<string>();
      for (const src of conds)
        for (const key of readsOf(src, f.owner)) {
          if (reported.has(key) || own.has(key) || loose.has(key)) continue;
          const earlier = [...writes.entries()].find(([i, set]) => i >= 0 && i < at.index && set.has(key));
          if (!earlier) continue;
          reported.add(key);
          v.add(
            'warning',
            'flow',
            f.id,
            `剧情图 ${f.id} / 节点 ${nid}`,
            `进入下一${term.chapter}时会清零：${show(key)}只在${label(earlier[0])}里改过，这里读到的总是初始值`,
          );
        }
    }
  }
}
