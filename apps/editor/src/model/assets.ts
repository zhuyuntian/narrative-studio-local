/** 素材页用的数据：素材清单（assets.yaml）、media/ 下的文件、谁引用了哪个素材 */
import { asList, asRecord, asText } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { importableSegments } from '@studio/project/files';
import { nodesOf } from './flow-ops.ts';
import { characterRefs, flowLabel, flowRefs, type Raw } from './project.ts';
import type { Edits } from './store.ts';

export const ASSETS_DOC = 'assets.yaml';

export const ASSET_TYPE_LABELS: Record<string, string> = {
  video: '视频',
  image: '图片',
  portrait: '立绘',
  bg: '背景',
  bgm: '音乐',
  sfx: '音效',
  voice: '配音',
};

export const STATUS_LABELS: Record<string, string> = {
  placeholder: '占位',
  draft: '初稿',
  final: '成品',
};

export interface AssetRef {
  index: number;
  id: string;
  value: Raw;
}

export const assetRefs = (values: DocValues): AssetRef[] =>
  asList(values[ASSETS_DOC]).map((item, index) => {
    const value = asRecord(item);
    return { index, id: asText(value.id), value };
  });

/** 名称只供显示；旧工程没填名称时继续显示标识。 */
export const assetLabel = (asset: Raw): string => asText(asset.name).trim() || asText(asset.id);
const fileName = (path: string): string => (path.split('/').pop() ?? '').replace(/\.[^.]*$/, '');

export type MediaKind = 'video' | 'image' | 'audio';

export function mediaKind(path: string): MediaKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  if (['mp4', 'webm'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return 'image';
  if (['mp3', 'm4a', 'wav', 'ogg'].includes(ext)) return 'audio';
  return null;
}

/** 素材类型和文件格式是否对得上（立绘、背景是图片，配乐、音效、配音是声音） */
export function typeFits(type: string, path: string): boolean {
  const kind = mediaKind(path);
  if (type === 'video') return kind === 'video';
  if (['image', 'portrait', 'bg'].includes(type)) return kind === 'image';
  return kind === 'audio';
}

const guessType = (path: string): string => {
  const kind = mediaKind(path);
  return kind === 'video' ? 'video' : kind === 'image' ? 'image' : 'bgm';
};

/** 上传文件放到 media/ 下的位置；文件名不能用时返回 null */
export function mediaPathFor(fileName: string): string | null {
  const path = `media/${fileName}`;
  return importableSegments(path) ? path : null;
}

/** 由文件名生成素材 id：只留小写字母、数字、下划线（一个都不剩时用类型名），重名时加序号 */
export function assetIdFor(path: string, taken: ReadonlySet<string>): string {
  const stem = (path.split('/').pop() ?? '').replace(/\.[^.]*$/, '');
  const base =
    stem
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '') || guessType(path);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** 把还没登记的文件登记进素材清单 */
export function registerFiles(values: DocValues, paths: readonly string[]): Edits {
  const list = asList(values[ASSETS_DOC]);
  const refs = assetRefs(values);
  const used = new Set(refs.map((a) => asText(a.value.file)));
  const taken = new Set(refs.map((a) => a.id));
  const added: Raw[] = [];
  for (const file of paths) {
    if (used.has(file)) continue;
    used.add(file);
    const id = assetIdFor(file, taken);
    taken.add(id);
    added.push({ id, name: fileName(file), type: guessType(file), file, status: 'placeholder' });
  }
  return added.length ? { [ASSETS_DOC]: [...list, ...added] } : {};
}

// ---------- 占位素材（在画布上直接新建，素材库同步登记） ----------

/** 占位素材预留的文件扩展名；导回真文件时按实际扩展名改 */
const PLACEHOLDER_EXT: Record<string, string> = {
  bg: 'jpg',
  image: 'jpg',
  portrait: 'png',
  video: 'mp4',
  bgm: 'mp3',
  sfx: 'mp3',
  voice: 'mp3',
};

/** 自动编号：类型名_三位序号（bg_001、video_012……），接着已有的最大号往后排 */
export function nextAssetId(values: DocValues, type: string): string {
  const refs = assetRefs(values);
  const taken = new Set(refs.map((a) => a.id));
  const files = new Set(refs.map((a) => asText(a.value.file)));
  const pattern = new RegExp(`^${type}_(\\d+)$`);
  let n = Math.max(0, ...refs.map((a) => Number(pattern.exec(a.id)?.[1] ?? 0)));
  for (;;) {
    n++;
    const id = `${type}_${String(n).padStart(3, '0')}`;
    if (!taken.has(id) && !files.has(placeholderFile(type, id))) return id;
  }
}

const placeholderFile = (type: string, id: string) => `media/${id}.${PLACEHOLDER_EXT[type] ?? 'bin'}`;

/** 登记一个占位素材；不给 id 时自动编号。返回编号和要写的改动 */
export function addPlaceholder(
  values: DocValues,
  type: string,
  description: string,
  id: string = nextAssetId(values, type),
  name?: string,
): { id: string; edits: Edits } {
  const entry: Raw = {
    id,
    name: name?.trim() || description.trim() || `${ASSET_TYPE_LABELS[type] ?? '素材'} ${id}`,
    type,
    file: placeholderFile(type, id),
    status: 'placeholder',
  };
  if (description.trim()) entry.description = description.trim();
  return { id, edits: { [ASSETS_DOC]: [...asList(values[ASSETS_DOC]), entry] } };
}

/** 一个素材 id 在素材库里的情况（没登记时 registered 为 false） */
export interface AssetInfo {
  registered: boolean;
  name: string;
  type: string;
  status: string;
  description: string;
  file: string;
}

export function assetInfo(values: DocValues, id: string): AssetInfo {
  const a = assetRefs(values).find((x) => x.id === id);
  if (!a) return { registered: false, name: id, type: '', status: '', description: '', file: '' };
  return {
    registered: true,
    name: assetLabel(a.value),
    type: asText(a.value.type),
    status: asText(a.value.status) || 'placeholder',
    description: asText(a.value.description),
    file: asText(a.value.file),
  };
}

/** 没有文件可放时的说明：占位素材写描述，其余说明缺什么 */
export function missingNote(info: Pick<AssetInfo, 'registered' | 'status' | 'description'>): string {
  if (!info.registered) return '素材库里没有';
  if (info.status === 'placeholder') return info.description ? `占位：${info.description}` : '占位';
  return '文件还没放';
}

/** 没被剧情或立绘用到的占位素材 */
export function unusedPlaceholders(values: DocValues, usage: ReadonlyMap<string, readonly Usage[]>): string[] {
  return assetRefs(values)
    .filter((a) => a.id && (asText(a.value.status) || 'placeholder') === 'placeholder' && !usage.get(a.id)?.length)
    .map((a) => a.id);
}

export function updateAsset(values: DocValues, index: number, next: Raw): Edits {
  const list = [...asList(values[ASSETS_DOC])];
  list[index] = next;
  return { [ASSETS_DOC]: list };
}

export function removeAsset(values: DocValues, index: number): Edits {
  return { [ASSETS_DOC]: asList(values[ASSETS_DOC]).filter((_, i) => i !== index) };
}

export interface Usage {
  /** 剧情图 id 或角色 id */
  flowId?: string;
  nodeId?: string;
  characterId?: string;
  label: string;
}

/** 每个素材被哪些剧情节点、角色立绘用到（按值查找，不区分字段） */
export function assetUsage(values: DocValues): Map<string, Usage[]> {
  const ids = new Set(
    assetRefs(values)
      .map((a) => a.id)
      .filter(Boolean),
  );
  const usage = new Map<string, Usage[]>();
  const note = (id: string, u: Usage) => {
    const list = usage.get(id) ?? [];
    if (!list.some((x) => x.label === u.label)) list.push(u);
    usage.set(id, list);
  };
  const walk = (v: unknown, found: (id: string) => void) => {
    if (typeof v === 'string') {
      if (ids.has(v)) found(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, found));
    else if (v && typeof v === 'object')
      Object.entries(v)
        .filter(
          ([key]) =>
            ![
              'title',
              'note',
              'name',
              'label',
              'description',
              'text',
              'narration',
              'outfitNames',
              'faceNames',
            ].includes(key),
        )
        .forEach(([, x]) => walk(x, found));
  };
  for (const f of flowRefs(values)) {
    const title = flowLabel(f.flow, f.id);
    for (const [nodeId, node] of Object.entries(nodesOf(f.flow))) {
      // 节点类型、去向不算引用
      const content = Object.fromEntries(Object.entries(node).filter(([k]) => k !== 'type' && k !== 'next'));
      walk(content, (id) => note(id, { flowId: f.id, nodeId, label: `${title} / ${nodeId}` }));
    }
  }
  for (const c of characterRefs(values)) {
    walk(c.value.portraits, (id) => note(id, { characterId: c.id, label: `${asText(c.value.name) || c.id} 的立绘` }));
  }
  return usage;
}

export const formatSize = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(0)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// ---------- 素材需求清单 ----------

export interface NeedRow {
  id: string;
  name: string;
  type: string;
  character: string;
  outfit: string;
  location: string;
  description: string;
  batch: string;
  file: string;
  note: string;
}

/** 还是占位的素材（导出给做素材的人） */
export function needRows(values: DocValues): NeedRow[] {
  const names = new Map(characterRefs(values).map((c) => [c.id, asText(c.value.name) || c.id]));
  return assetRefs(values)
    .filter((a) => a.id && (asText(a.value.status) || 'placeholder') === 'placeholder')
    .map((a) => {
      const v = a.value;
      const who = asText(v.character);
      return {
        id: a.id,
        name: assetLabel(v),
        type: asText(v.type),
        character: who ? (names.get(who) ?? who) : '',
        outfit: asText(v.outfit),
        location: asText(v.location),
        description: asText(v.description),
        batch: asText(v.batch),
        file: asText(v.file),
        note: asText(v.note),
      };
    });
}

const CSV_COLUMNS: [keyof NeedRow, string][] = [
  ['id', '编号'],
  ['name', '名称'],
  ['type', '类型'],
  ['character', '角色'],
  ['outfit', '服装'],
  ['location', '场景'],
  ['description', '描述'],
  ['batch', '批次'],
  ['file', '文件'],
  ['note', '备注'],
];

/** 字节序标记：Excel 靠它认出 UTF-8 */
const BOM = String.fromCharCode(0xfeff);

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

/** CSV（带 BOM，Excel 直接打开不乱码）；类型写中文 */
export function needCsv(rows: readonly NeedRow[]): string {
  const lines = [
    CSV_COLUMNS.map(([, h]) => h).join(','),
    ...rows.map((r) =>
      CSV_COLUMNS.map(([k]) => csvCell(k === 'type' ? (ASSET_TYPE_LABELS[r.type] ?? r.type) : r[k])).join(','),
    ),
  ];
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** JSON：给程序用，字段用英文 */
export function needJson(project: { id: string; name: string }, rows: readonly NeedRow[]): string {
  return `${JSON.stringify({ format: 1, project, assets: rows }, null, 2)}\n`;
}

const extOf = (name: string) => /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
const stemOf = (name: string) => (name.split('/').pop() ?? '').replace(/\.[^.]*$/, '');

export interface Returned {
  name: string;
  assetId: string;
  /** 放到哪里（media/ 下） */
  path: string;
}

/**
 * 做好的文件按编号命名导回：文件名（去掉扩展名，不分大小写）等于素材编号就算对上。
 * 扩展名和原来一样时放回原来的位置，否则换成新的扩展名。
 */
export function matchReturned(
  values: DocValues,
  names: readonly string[],
): { matched: Returned[]; unmatched: string[] } {
  const byId = new Map(assetRefs(values).map((a) => [a.id.toLowerCase(), a]));
  const matched: Returned[] = [];
  const unmatched: string[] = [];
  for (const name of names) {
    const asset = byId.get(stemOf(name).toLowerCase());
    const ext = extOf(name);
    if (!asset || !mediaKind(name)) {
      unmatched.push(name);
      continue;
    }
    const file = asText(asset.value.file);
    const keep = file.startsWith('media/') && importableSegments(file) && extOf(file) === ext;
    const moved = file.startsWith('media/') ? file.replace(/\.[^./]*$/, `.${ext}`) : '';
    const path = keep ? file : moved && importableSegments(moved) ? moved : `media/${asset.id}.${ext}`;
    matched.push({ name, assetId: asset.id, path });
  }
  return { matched, unmatched };
}

/** 导回成功后：素材指向新文件，占位的改成初稿 */
export function applyReturned(values: DocValues, done: readonly Returned[]): Edits {
  if (!done.length) return {};
  const list = asList(values[ASSETS_DOC]).map((item) => {
    const a = asRecord(item);
    const hit = done.find((d) => d.assetId === a.id);
    if (!hit) return item;
    const status = asText(a.status) || 'placeholder';
    return { ...a, file: hit.path, status: status === 'placeholder' ? 'draft' : status };
  });
  return { [ASSETS_DOC]: list };
}
