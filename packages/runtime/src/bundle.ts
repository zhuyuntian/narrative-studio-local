/**
 * 导出内容包格式（与平台无关）与素材地址解析。
 * 纯函数，无 IO、无浏览器/Node API。
 */
import { asRecord, asText, type ProjectBundle } from '@studio/kernel';

export type MediaDeliveryMode = 'bundled' | 'remote' | 'hybrid';

export interface ExportMediaEntry {
  /** 工程内素材路径，如 media/bg_room.jpg 或 bg/room.jpg */
  file: string;
  kind: string;
  name?: string;
  status?: string;
  note?: string;
  delivery: 'bundled' | 'remote';
  size?: number;
}

export interface ExportBundleMeta {
  id: string;
  name: string;
  version: string;
  screen: { width: number; height: number };
  /** 可选：标题封面页背景素材 ID */
  coverAsset?: string;
  /** 可选：应用图标素材 ID */
  iconAsset?: string;
}

export interface SteamAchievementDef {
  /** 内部来源键，如 "end:dock/end_good" 或 "chapter:ch1" */
  sourceKey: string;
  /** Steamworks 成就 API Name，如 "ACH_END_DOCK_END_GOOD" */
  apiName: string;
  kind: 'end' | 'chapter';
  label: string;
}

export interface ExportBundleSteam {
  appId: number;
  /** sourceKey -> Steam Achievement API Name */
  achievements: Record<string, string>;
}

export interface ExportBundle {
  formatVersion: 1;
  engineVersion: string;
  /** 对规范化工程数据计算的 SHA-256 哈希，用于发现内容更新 */
  contentHash: string;
  builtAt: string;
  target: string;
  meta: ExportBundleMeta;
  bundle: ProjectBundle;
  media: {
    mode: MediaDeliveryMode;
    remoteBase?: string;
    entries: Record<string, ExportMediaEntry>;
  };
  /** 仅 Steam 发行包写入：AppID 与结局/章节到 Steam 成就 API Name 的映射 */
  steam?: ExportBundleSteam;
}

function toApiSlug(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
}

/** 自动提取工程内全部章节通关与结局节点，生成稳定的 Steam 成就清单 */
export function extractSteamAchievements(bundle: ProjectBundle): SteamAchievementDef[] {
  const out: SteamAchievementDef[] = [];
  const usedNames = new Set<string>();
  const allocName = (prefix: string, raw: string): string => {
    const base = `${prefix}_${toApiSlug(raw) || 'ITEM'}`;
    let name = base;
    for (let i = 2; usedNames.has(name); i++) name = `${base}_${i}`;
    usedNames.add(name);
    return name;
  };

  for (const ch of bundle.manifest.chapters ?? []) {
    out.push({
      sourceKey: `chapter:${ch.id}`,
      apiName: allocName('ACH_CH', ch.id),
      kind: 'chapter',
      label: `通关章节：${ch.title || ch.id}`,
    });
  }

  for (const flow of bundle.flows) {
    for (const [nodeId, node] of Object.entries(flow.nodes)) {
      if (node.type !== 'end') continue;
      const rec = asRecord(node);
      const endingId = asText(rec.ending);
      const title = asText(rec.title) || endingId || nodeId;
      out.push({
        sourceKey: `end:${flow.id}/${nodeId}`,
        apiName: allocName('ACH_END', endingId || `${flow.id}_${nodeId}`),
        kind: 'end',
        label: `达成结局：${title}`,
      });
    }
  }

  return out;
}

export interface ResolvedMedia {
  url: string | null;
  name?: string;
  placeholder?: boolean;
  note?: string;
}

/** 规范化 JSON（键按字典序稳定排序），确保同样内容在不同环境下生成相同哈希 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}

/** 去掉前导 media/ 或 /，规范成相对路径并逐段 URL 编码 */
function encodeRelPath(file: string): string {
  const clean = file.replace(/^\/+/, '').replace(/^media\//, '');
  return clean
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

/**
 * 解析素材在运行时的访问地址：
 * - bundled 素材走 `bundledBase`（默认 `./media`）
 * - remote 素材走 `runtimeRemoteBase ?? exportBundle.media.remoteBase`
 * - 占位素材或缺少文件返回 `url: null`，由播放器降级显示占位卡
 */
export function resolveMedia(
  exportBundle: ExportBundle,
  assetId: string,
  options?: { bundledBase?: string; remoteBase?: string; signedUrls?: Readonly<Record<string, string>> },
): ResolvedMedia {
  const entry = exportBundle.media.entries[assetId];
  if (!entry) return { url: null, note: `未登记素材 ${assetId}` };
  if (entry.status === 'placeholder') {
    return {
      url: null,
      placeholder: true,
      ...(entry.name ? { name: entry.name } : {}),
      ...(entry.note ? { note: entry.note } : {}),
    };
  }
  const relRaw = entry.file.replace(/^\/+/, '').replace(/^media\//, '');
  const rel = encodeRelPath(entry.file);
  if (!rel) return { url: null, ...(entry.name ? { name: entry.name } : {}), note: '缺少文件路径' };

  if (entry.delivery === 'remote') {
    const signed = options?.signedUrls?.[relRaw];
    if (signed) return { url: signed, ...(entry.name ? { name: entry.name } : {}) };
    const base = (options?.remoteBase ?? exportBundle.media.remoteBase ?? '').replace(/\/+$/, '');
    if (!base) {
      return {
        url: null,
        ...(entry.name ? { name: entry.name } : {}),
        note: '未配置在线素材地址（mediaBase）',
      };
    }
    return { url: `${base}/${rel}`, ...(entry.name ? { name: entry.name } : {}) };
  }

  const bundledBase = (options?.bundledBase ?? './media').replace(/\/+$/, '');
  return { url: `${bundledBase}/${rel}`, ...(entry.name ? { name: entry.name } : {}) };
}
