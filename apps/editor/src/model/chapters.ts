/**
 * 章与小节（EDITOR_PLAN 第 11 节）：章列表记在 project.yaml 的 chapters 里，每章的 sections 是它的小节（剧情图 id）。
 * 编号由顺序自动生成，叫法由 terms 决定（不填为 章 / 节）。
 */
import { asList, asRecord, asText, type NodeEditor } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { nodesOf } from './flow-ops.ts';
import {
  createFlow,
  flowLabel,
  flowRefs,
  manifestOf,
  removeFlow,
  type FlowRef,
  type NewFlow,
  type Raw,
} from './project.ts';
import type { Edits } from './store.ts';

export interface Terms {
  chapter: string;
  section: string;
}

export interface Chapter {
  id: string;
  title: string;
  summary: string;
  sections: string[];
}

export const DEFAULT_TERMS: Terms = { chapter: '章', section: '节' };

export function termsOf(values: DocValues): Terms {
  const t = asRecord(manifestOf(values).terms);
  return { chapter: asText(t.chapter) || DEFAULT_TERMS.chapter, section: asText(t.section) || DEFAULT_TERMS.section };
}

export function chaptersOf(values: DocValues): Chapter[] {
  return asList(manifestOf(values).chapters).map((item) => {
    const c = asRecord(item);
    return {
      id: asText(c.id),
      title: asText(c.title),
      summary: asText(c.summary),
      sections: asList(c.sections).map(asText).filter(Boolean),
    };
  });
}

const DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 1 → 一，10 → 十，12 → 十二，20 → 二十，105 → 105（超过 99 用阿拉伯数字） */
export function cnNumber(n: number): string {
  if (n < 1 || n > 99 || !Number.isInteger(n)) return String(n);
  if (n < 10) return DIGITS[n] ?? String(n);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens === 1 ? '' : DIGITS[tens]}十${ones ? DIGITS[ones] : ''}`;
}

/** index 从 0 数：第一章、第二节 */
export const ordinal = (term: string, index: number) => `第${cnNumber(index + 1)}${term}`;

export interface ChapterGroup {
  chapter: Chapter;
  index: number;
  /** 这一章里存在的小节，按章内顺序 */
  sections: FlowRef[];
}

export interface FlowGroups {
  chapters: ChapterGroup[];
  /** 不属于任何章的剧情图 */
  loose: FlowRef[];
}

/** 按章分组；同一张剧情图写在两章里时算前一章，不存在的小节跳过（检查会报） */
export function groupFlows(values: DocValues): FlowGroups {
  const refs = flowRefs(values);
  const byId = new Map(refs.map((r) => [r.id, r]));
  const used = new Set<string>();
  const chapters = chaptersOf(values).map((chapter, index) => {
    const sections = chapter.sections.flatMap((id) => {
      const ref = byId.get(id);
      if (!ref || used.has(id)) return [];
      used.add(id);
      return [ref];
    });
    return { chapter, index, sections };
  });
  return { chapters, loose: refs.filter((r) => !used.has(r.id)) };
}

/** 这张剧情图在哪一章、第几节；不属于任何章时为 undefined */
export function sectionPlace(
  values: DocValues,
  flowId: string,
): { chapter: Chapter; chapterIndex: number; sectionIndex: number } | undefined {
  for (const g of groupFlows(values).chapters) {
    const i = g.sections.findIndex((r) => r.id === flowId);
    if (i >= 0) return { chapter: g.chapter, chapterIndex: g.index, sectionIndex: i };
  }
  return undefined;
}

// ---------- 改章列表（都返回新的 project.yaml 内容） ----------

const rawChapters = (m: Raw): Raw[] => asList(m.chapters).map(asRecord);
const withChapters = (m: Raw, list: Raw[]): Raw => ({ ...m, chapters: list });

/** 改 project.yaml 里的章列表 */
export const chapterEdit = (values: DocValues, f: (m: Raw) => Raw): Edits => ({
  'project.yaml': f(manifestOf(values)),
});

export function freeChapterId(m: Raw): string {
  const used = new Set(rawChapters(m).map((c) => asText(c.id)));
  for (let i = 1; ; i++) if (!used.has(`ch${i}`)) return `ch${i}`;
}

export const addChapter = (m: Raw, spec: { id: string; title: string }): Raw =>
  withChapters(m, [...rawChapters(m), { id: spec.id, title: spec.title, sections: [] }]);

/** 改章名、简介；简介为空时去掉这一项 */
export const patchChapter = (m: Raw, id: string, patch: { title?: string; summary?: string }): Raw =>
  withChapters(
    m,
    rawChapters(m).map((c) => {
      if (asText(c.id) !== id) return c;
      const next: Raw = { ...c, ...(patch.title !== undefined ? { title: patch.title } : {}) };
      if (patch.summary !== undefined) {
        if (patch.summary) next.summary = patch.summary;
        else delete next.summary;
      }
      return next;
    }),
  );

/** 删掉一章：里面的小节变成未分章，剧情图本身不删 */
export const removeChapter = (m: Raw, id: string): Raw =>
  withChapters(
    m,
    rawChapters(m).filter((c) => asText(c.id) !== id),
  );

function shift<T>(list: readonly T[], i: number, delta: number): T[] {
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const next = [...list];
  [next[i], next[j]] = [next[j] as T, next[i] as T];
  return next;
}

/** 章往前（-1）或往后（+1）挪一位 */
export const shiftChapter = (m: Raw, id: string, delta: number): Raw => {
  const list = rawChapters(m);
  return withChapters(
    m,
    shift(
      list,
      list.findIndex((c) => asText(c.id) === id),
      delta,
    ),
  );
};

const sectionsOf = (c: Raw) => asList(c.sections).map(asText);

/** 把剧情图放进某一章（默认放到末尾）；chapterId 为 null 时变成未分章。会先从别的章里拿掉 */
export const placeSection = (m: Raw, flowId: string, chapterId: string | null, index?: number): Raw =>
  withChapters(
    m,
    rawChapters(m).map((c) => {
      const rest = sectionsOf(c).filter((s) => s !== flowId);
      if (asText(c.id) !== chapterId) return { ...c, sections: rest };
      const at = index === undefined ? rest.length : Math.max(0, Math.min(index, rest.length));
      return { ...c, sections: [...rest.slice(0, at), flowId, ...rest.slice(at)] };
    }),
  );

/** 小节在章内往前（-1）或往后（+1）挪一位 */
export const shiftSection = (m: Raw, flowId: string, delta: number): Raw =>
  withChapters(
    m,
    rawChapters(m).map((c) => {
      const list = sectionsOf(c);
      const i = list.indexOf(flowId);
      return i < 0 ? c : { ...c, sections: shift(list, i, delta) };
    }),
  );

/** 新建一张剧情图并作为小节加到这一章末尾 */
export function createSection(values: DocValues, chapterId: string, spec: NewFlow): Edits {
  const edits = createFlow(values, spec);
  edits['project.yaml'] = placeSection(asRecord(edits['project.yaml'] ?? manifestOf(values)), spec.id, chapterId);
  return edits;
}

/** 删除一张剧情图（节）：同时从章列表里拿掉 */
export function removeSection(values: DocValues, ref: FlowRef): { edits: Edits; trashCopy: boolean } {
  const result = removeFlow(values, ref);
  if (sectionPlace(values, ref.id))
    result.edits['project.yaml'] = placeSection(
      asRecord(result.edits['project.yaml'] ?? manifestOf(values)),
      ref.id,
      null,
    );
  return result;
}

// ---------- 章画布：这一章的小节卡片与连线 ----------

export interface SectionCard {
  id: string;
  index: number;
  /** 第几列：从开头小节起要经过几次跳转 */
  depth: number;
  row: number;
}

export interface SectionLink {
  from: string;
  to: string;
  /** 节点类型的名称，如"跳转""调用" */
  label: string;
}

/** 连到这一章以外的剧情图 */
export interface OutsideLink extends SectionLink {
  /** 对方在哪：如"第二章 撤离 · 第一节"，未分章、不存在 */
  place: string;
  /** 对方的显示名 */
  title: string;
}

export interface ChapterGraph {
  cards: SectionCard[];
  links: SectionLink[];
  exits: OutsideLink[];
  entries: OutsideLink[];
}

export function chapterGraph(
  values: DocValues,
  editors: ReadonlyMap<string, NodeEditor>,
  chapterId: string,
): ChapterGraph {
  const groups = groupFlows(values);
  const group = groups.chapters.find((g) => g.chapter.id === chapterId);
  const sections = group?.sections ?? [];
  const mine = new Set(sections.map((s) => s.id));
  const refs = flowRefs(values);
  const byId = new Map(refs.map((r) => [r.id, r]));
  const terms = termsOf(values);
  const placeOf = (id: string): string => {
    if (!byId.has(id)) return '不存在';
    for (const g of groups.chapters) {
      const i = g.sections.findIndex((s) => s.id === id);
      if (i >= 0) return `${ordinal(terms.chapter, g.index)} ${g.chapter.title} · ${ordinal(terms.section, i)}`;
    }
    return `未分${terms.chapter}`;
  };
  const titleOf = (id: string) => {
    const ref = byId.get(id);
    return ref ? flowLabel(ref.flow, id) : id;
  };

  const links: SectionLink[] = [];
  const exits: OutsideLink[] = [];
  const entries: OutsideLink[] = [];
  const seen = new Set<string>();
  for (const f of refs) {
    for (const node of Object.values(nodesOf(f.flow))) {
      const editor = editors.get(asText(node.type));
      const to = editor?.target?.(node);
      if (!editor || !to) continue;
      const key = `${f.id}>${to}>${editor.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const link = { from: f.id, to, label: editor.label };
      if (mine.has(f.id) && mine.has(to)) links.push(link);
      else if (mine.has(f.id)) exits.push({ ...link, place: placeOf(to), title: titleOf(to) });
      else if (mine.has(to)) entries.push({ ...link, place: placeOf(f.id), title: titleOf(f.id) });
    }
  }

  // 从开头小节出发逐层往右排；走不到的从没有入边的小节再出发
  const out = new Map<string, string[]>();
  const incoming = new Set<string>();
  for (const l of links) {
    out.set(l.from, [...(out.get(l.from) ?? []), l.to]);
    if (l.from !== l.to) incoming.add(l.to);
  }
  const depth = new Map<string, number>();
  const walk = (root: string, base: number) => {
    if (depth.has(root)) return;
    depth.set(root, base);
    const queue = [root];
    while (queue.length) {
      const id = queue.shift() as string;
      for (const next of out.get(id) ?? []) {
        if (depth.has(next)) continue;
        depth.set(next, (depth.get(id) ?? 0) + 1);
        queue.push(next);
      }
    }
  };
  const first = sections[0];
  if (first) walk(first.id, 0);
  for (const s of sections) if (!incoming.has(s.id)) walk(s.id, 0);
  for (const s of sections) walk(s.id, 0);
  const rows = new Map<number, number>();
  const cards = sections.map((s, index) => {
    const d = depth.get(s.id) ?? 0;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    return { id: s.id, index, depth: d, row };
  });
  return { cards, links, exits, entries };
}

/** 界面上怎么称呼一张剧情图：分了章的工程叫"节"（照工程的叫法），没分章的叫"剧情图" */
export function unitWords(values: DocValues): { name: string; self: string } {
  if (!chaptersOf(values).length) return { name: '剧情图', self: '这张剧情图' };
  const { section } = termsOf(values);
  return { name: section, self: `这一${section}` };
}
