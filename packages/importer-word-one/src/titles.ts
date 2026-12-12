/**
 * 给导入的剧情图配标题：word_one 的剧情图没有标题，剧情侧写的通读剧本（content/SCRIPT_READABLE.md）里
 * 每场戏有中文小标题。小标题里写了剧情图 id 的直接对上；没写的，按这一节提到的视频素材找用了它的剧情图，
 * 只对上一张时才用。正文里还有两种写法也算：表格格子"调色蹭颜料（`id`）"，
 * 列表项"**《空掉的青梧二层》**（`id`…）"。
 * 对不上的不编，留给作者在编辑器里补。
 */
import type { ProjectFiles } from '@studio/project/files';

type Raw = Record<string, unknown>;

/** 去掉"第 1 场 ·""分支 A（…）·""线 1：""Day 6 晚："这类编号和时间前缀，以及结尾的括注 */
export function cleanTitle(heading: string): string {
  let t = heading.replace(/^#+\s*/, '').trim();
  t = t.replace(/（[^（）]*）\s*$/, '').trim();
  t = t.replace(/^(第\s*\d+\s*场|分支\s*[A-Z0-9]+|线\s*\d+)\s*(（[^）]*）)?\s*[·：:]\s*/, '');
  t = t.replace(/^Day\s*\d+(\s*[–-]\s*\d+)?\+?\s*[早中午晚夜傍深凌晨上下]*\s*[：:]\s*/, '');
  return t.trim();
}

function videosOf(flow: Raw): string[] {
  const out: string[] = [];
  for (const node of Object.values((flow.nodes ?? {}) as Record<string, Raw>)) {
    for (const step of (node.steps ?? []) as Raw[]) {
      const v = step?.video;
      const id = typeof v === 'string' ? v : typeof (v as Raw)?.id === 'string' ? ((v as Raw).id as string) : '';
      if (id) out.push(id);
    }
  }
  return out;
}

/** 剧情图 id → 从通读剧本里找到的标题 */
export function titlesFromScript(
  markdown: string,
  flowIds: readonly string[],
  flows: readonly Raw[],
): Map<string, string> {
  const known = new Set(flowIds);
  const byVideo = new Map<string, Set<string>>();
  for (const f of flows) {
    for (const v of videosOf(f)) {
      const set = byVideo.get(v) ?? new Set<string>();
      set.add(String(f.id));
      byVideo.set(v, set);
    }
  }
  const parts = markdown.split(/^(#{3,4} .*)$/m);
  const direct = new Map<string, string>();
  const viaVideo = new Map<string, string>();
  for (let i = 1; i < parts.length; i += 2) {
    const heading = parts[i] ?? '';
    const body = (parts[i + 1] ?? '').split(/^#{2} /m)[0] ?? '';
    const ids = [...heading.matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1] ?? '').filter((id) => known.has(id));
    if (ids.length === 1) {
      const id = ids[0] ?? '';
      // 标题取 id 所在括注之前的部分
      const before = heading.slice(0, heading.indexOf('`' + id + '`'));
      const cut = before.lastIndexOf('（');
      const title = cleanTitle(cut >= 0 ? before.slice(0, cut) : before);
      if (title && !direct.has(id)) direct.set(id, title);
      continue;
    }
    if (ids.length > 1) continue;
    const candidates = new Set<string>();
    for (const m of body.matchAll(/`([a-z0-9_]+)`/g)) for (const f of byVideo.get(m[1] ?? '') ?? []) candidates.add(f);
    if (candidates.size !== 1) continue;
    const id = [...candidates][0] ?? '';
    const title = cleanTitle(heading);
    if (title && !viaVideo.has(id)) viaVideo.set(id, title);
  }
  const inline = inlineTitles(markdown, known);
  return new Map([...viaVideo, ...inline, ...direct]);
}

/** 正文里的表格格子和列表项 */
function inlineTitles(markdown: string, known: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  const flowOf = (id: string) => (known.has(id) ? id : '');
  for (const line of markdown.split(/\r?\n/)) {
    if (/^#/.test(line)) continue;
    for (const m of line.matchAll(/\*\*《([^》]+)》\*\*（`([a-z0-9_]+)`/g)) {
      const id = flowOf(m[2] ?? '');
      const title = (m[1] ?? '').trim();
      if (id && title && !out.has(id)) out.set(id, title);
    }
    if (!line.trimStart().startsWith('|')) continue;
    for (const cell of line.split('|')) {
      const m = /^\s*([^|（`*]+?)\s*（`([a-z0-9_]+)`）\s*$/.exec(cell);
      const id = known.has(m?.[2] ?? '') ? (m?.[2] ?? '') : '';
      const title = cleanTitle(m?.[1] ?? '');
      if (id && title && !out.has(id)) out.set(id, title);
    }
  }
  return out;
}

/** 把标题写进还没有标题的剧情图（放在 id 后面），返回写了几张 */
export function applyTitles(files: ProjectFiles, titles: ReadonlyMap<string, string>): number {
  let n = 0;
  files.flows = files.flows.map((file) => ({
    ...file,
    values: file.values.map((item) => {
      const f = item as Raw;
      const title = titles.get(String(f.id));
      if (!title || typeof f.title === 'string') return item;
      n++;
      const { id, ...rest } = f;
      return { id, title, ...rest };
    }),
  }));
  return n;
}
