/**
 * 章节菜单的记录（EDITOR_PLAN 第 11.3 节）：解锁了哪些章、走完了哪些章、每章的进章记录。
 * 单独保存，不跟着一局的进度走；内核只发 chapterEnter / chapterClear 命令，这里把它们记下来。纯函数。
 */
import { asList, asRecord, asText, type Carry, type Command } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { chaptersOf, groupFlows, termsOf, ordinal } from './chapters.ts';
import { nodeOrder, nodesOf, type PortsOf } from './flow-ops.ts';
import type { Entry, PlayState } from './play.ts';
import { configPath, enabledIds, flowLabel } from './project.ts';

/** 从章的开头走到一个选择：进章记录 + 之后的操作 */
export interface ReachPath {
  carry: Carry;
  entries: Entry[];
}

export interface Progress {
  unlocked: string[];
  cleared: string[];
  /** 章 id → 进入这一章那一刻的状态 */
  carries: Record<string, Carry>;
  /** 回溯：章 id → 选项节点（剧情图/节点）→ 怎么走到这里（最近一次） */
  reach: Record<string, Record<string, ReachPath>>;
  /** 探索记录：选过的选项（剧情图/节点 → 选项下标）、到过的结束节点；只增不减 */
  explored: { options: Record<string, number[]>; ends: string[] };
}

export const EMPTY_PROGRESS: Progress = {
  unlocked: [],
  cleared: [],
  carries: {},
  reach: {},
  explored: { options: {}, ends: [] },
};

/** 从存下来的数据还原（可能是旧版本或被改坏的） */
export function parseProgress(raw: unknown): Progress {
  const r = asRecord(raw);
  const ids = (v: unknown) => asList(v).map(asText).filter(Boolean);
  const explored = asRecord(r.explored);
  return {
    unlocked: ids(r.unlocked),
    cleared: ids(r.cleared),
    carries: Object.fromEntries(Object.entries(asRecord(r.carries)).map(([k, v]) => [k, asRecord(v) as Carry])),
    reach: Object.fromEntries(
      Object.entries(asRecord(r.reach)).map(([ch, points]) => [
        ch,
        Object.fromEntries(
          Object.entries(asRecord(points)).map(([key, p]) => {
            const path = asRecord(p);
            return [key, { carry: asRecord(path.carry) as Carry, entries: asList(path.entries) as Entry[] }];
          }),
        ),
      ]),
    ),
    explored: {
      options: Object.fromEntries(
        Object.entries(asRecord(explored.options)).map(([k, v]) => [k, asList(v).filter((x): x is number => typeof x === 'number')]),
      ),
      ends: ids(explored.ends),
    },
  };
}

const add = (list: string[], id: string) => (list.includes(id) ? list : [...list, id]);

/** 把一局里的章节命令记进去：进入一章就解锁并换上新的进章记录；已解锁的不会再锁上 */
export function absorb(progress: Progress, commands: readonly Command[]): Progress {
  let next = progress;
  for (const c of commands) {
    if (c.t === 'chapterEnter')
      next = { ...next, unlocked: add(next.unlocked, c.chapter), carries: { ...next.carries, [c.chapter]: c.carry } };
    else if (c.t === 'chapterClear') next = { ...next, cleared: add(next.cleared, c.chapter) };
  }
  return next;
}

/** 把一局记进去：章节命令、走到过的选择（剧情树跳回用）、探索记录 */
export function absorbPlay(progress: Progress, play: PlayState, history: readonly Entry[]): Progress {
  const commands = play.log.flatMap((i) => (i.t === 'command' ? [i.command] : []));
  const next = absorb(progress, commands);
  const reach = { ...next.reach };
  for (const r of play.reaches)
    reach[r.chapter] = { ...reach[r.chapter], [r.key]: { carry: r.carry, entries: history.slice(r.at, r.upto) } };
  const options = { ...next.explored.options };
  for (const c of play.state?.choices ?? []) {
    const key = `${c.flowId}/${c.nodeId}`;
    const had = options[key] ?? [];
    if (c.chosen >= 0 && !had.includes(c.chosen)) options[key] = [...had, c.chosen].sort((a, b) => a - b);
  }
  let ends = next.explored.ends;
  for (const c of commands) if (c.t === 'endReached') ends = add(ends, `${c.flowId}/${c.nodeId}`);
  return { ...next, reach, explored: { options, ends } };
}

export interface MenuItem {
  id: string;
  /** 如"第二章 撤离" */
  label: string;
  summary: string;
  /** 开头小节 */
  opening: string | undefined;
  unlocked: boolean;
  cleared: boolean;
  /** 从这一章往下玩会覆盖后面各章的记录 */
  overwrites: boolean;
}

/** 工程是否用章节菜单：启用了章节模块并且有章 */
export const usesChapterMenu = (values: DocValues): boolean =>
  enabledIds(values).includes('chapters') && chaptersOf(values).length > 0;

/** 进入下一章时清零 */
export const resetsBetweenChapters = (values: DocValues): boolean =>
  asText(asRecord(values[configPath(values, 'chapters')]).carry) === 'reset';

/** 章节菜单的各项；第一章总是可选 */
export function menuItems(values: DocValues, progress: Progress): MenuItem[] {
  const chapters = chaptersOf(values);
  const terms = termsOf(values);
  return chapters.map((c, i) => ({
    id: c.id,
    label: `${ordinal(terms.chapter, i)} ${c.title}`.trim(),
    summary: c.summary,
    opening: c.sections[0],
    unlocked: i === 0 || progress.unlocked.includes(c.id),
    cleared: progress.cleared.includes(c.id),
    overwrites: chapters.slice(i + 1).some((later) => later.id in progress.carries),
  }));
}

// ---------- 剧情树（回溯模块） ----------

export interface TreeOption {
  index: number;
  text: string;
  explored: boolean;
}

export interface TreeChoice {
  /** 剧情图/节点 */
  key: string;
  nodeId: string;
  prompt: string;
  options: TreeOption[];
  /** 走到过（能跳回来） */
  reached: boolean;
}

export interface TreeEnd {
  key: string;
  title: string;
  reached: boolean;
}

export interface TreeSection {
  id: string;
  label: string;
  choices: TreeChoice[];
  ends: TreeEnd[];
}

/** 一章的剧情树：按节排列这一章的选择和结局，标出走过的 */
export function chapterTree(values: DocValues, portsOf: PortsOf, chapterId: string, progress: Progress): TreeSection[] {
  const group = groupFlows(values).chapters.find((g) => g.chapter.id === chapterId);
  const terms = termsOf(values);
  const reach = progress.reach[chapterId] ?? {};
  // 结局的显示名：多结局模块里登记的标题（通用尾声和各角色的结局）
  const endingTitles = new Map<string, string>();
  const note = (list: unknown) =>
    asList(list).forEach((e) => {
      const r = asRecord(e);
      if (asText(r.id) && asText(r.title)) endingTitles.set(asText(r.id), asText(r.title));
    });
  note(asRecord(values[configPath(values, 'endings')]).epilogues);
  for (const [path, doc] of Object.entries(values))
    if (path.startsWith('characters/')) note(asRecord(asRecord(doc).ext).endings);
  return (group?.sections ?? []).map((ref, i) => {
    const nodes = nodesOf(ref.flow);
    const order = nodeOrder(ref.flow, portsOf);
    const choices: TreeChoice[] = [];
    const ends: TreeEnd[] = [];
    for (const nodeId of order) {
      const node = nodes[nodeId] ?? {};
      const key = `${ref.id}/${nodeId}`;
      if (node.type === 'choice') {
        const explored = progress.explored.options[key] ?? [];
        choices.push({
          key,
          nodeId,
          prompt: asText(node.title) || asText(node.prompt) || '选择',
          options: asList(node.options).map((o, index) => ({
            index,
            text: asText(asRecord(o).text),
            explored: explored.includes(index),
          })),
          reached: key in reach,
        });
      } else if (node.type === 'end') {
        const ending = asText(node.ending);
        ends.push({
          key,
          title: asText(node.title) || endingTitles.get(ending) || ending || '结局',
          reached: progress.explored.ends.includes(key),
        });
      }
    }
    return { id: ref.id, label: `${ordinal(terms.section, i)} ${flowLabel(ref.flow, ref.id)}`, choices, ends };
  });
}

/** 剧情树上能不能跳回（何时可跳由回溯模块的设置决定） */
export function canJump(
  values: DocValues,
  progress: Progress,
  chapterId: string,
  jump: 'chapterCleared' | 'anytime' | 'allCleared',
): boolean {
  if (jump === 'anytime') return true;
  if (jump === 'chapterCleared') return progress.cleared.includes(chapterId);
  const last = chaptersOf(values).at(-1);
  return !!last && progress.cleared.includes(last.id);
}

/** 回溯模块的设置（原始配置，可能写到一半） */
export function rewindSettings(values: DocValues): {
  on: boolean;
  jump: 'chapterCleared' | 'anytime' | 'allCleared';
  unexplored: 'lock' | 'text' | 'hide';
} {
  const c = asRecord(values[configPath(values, 'rewind')]);
  const jump = asText(c.jump);
  const unexplored = asText(c.unexplored);
  return {
    on: enabledIds(values).includes('rewind'),
    jump: jump === 'anytime' || jump === 'allCleared' ? jump : 'chapterCleared',
    unexplored: unexplored === 'text' || unexplored === 'hide' ? unexplored : 'lock',
  };
}
