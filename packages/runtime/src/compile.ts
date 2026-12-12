/**
 * 平台无关的工程编译与导出体检（纯函数，无 Node / 浏览器 API）。
 * 浏览器编辑器可直接调用它产出 ExportBundle（bundle.json）再提交给 Node 或未来的 .NET 8 服务端打包，
 * 避免在 C# 服务端重复实现叙事内核与校验器。
 */
import {
  compileProject,
  ENGINE_VERSION,
  hasErrors,
  parseProject,
  validateProject,
  type Asset,
  type Issue,
  type ModuleDef,
  type RawProject,
} from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { canonicalJson, type ExportBundle, type ExportMediaEntry, type MediaDeliveryMode } from './bundle.ts';
import { sha256Hex } from './sha256.ts';
import type { ExportTargetId } from './targets.ts';

export const DEFAULT_HYBRID_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export interface MediaFileStat {
  /** 工程内相对路径，如 media/bg_room.jpg 或 bg_room.jpg */
  path: string;
  size: number;
}

export interface CompileBundleOptions {
  target: ExportTargetId;
  mediaMode: MediaDeliveryMode;
  /** 由调用方传入时间戳（纯逻辑包不读 Date） */
  builtAt: string;
  /** 工程里实际存在的素材文件列表（来自磁盘或数据库 project_media） */
  mediaFiles: readonly MediaFileStat[];
  remoteBase?: string;
  hybridMaxBytes?: number;
  title?: string;
  version?: string;
  coverAsset?: string;
  iconAsset?: string;
  forbidPlaceholders?: boolean;
  /** 读文件阶段已发现的额外问题（如 YAML 语法错误） */
  extraIssues?: readonly Issue[];
  registry?: readonly ModuleDef[];
}

export interface CompiledBundleResult {
  exportBundle: ExportBundle;
  /** 需要随包打包的素材列表（供 Node 或 .NET 8 打包器拉取） */
  bundledAssets: { assetId: string; mediaPath: string; relOut: string; size: number }[];
  placeholderAssets: string[];
  missingFiles: string[];
  warnings: string[];
}

export interface BundleReadiness {
  errors: number;
  warnings: number;
  totalAssets: number;
  placeholderAssets: number;
  missingAssets: number;
  estimatedMediaBytes: number;
  title: string;
  version: string;
  screen: { width: number; height: number };
}

function formatIssueLine(i: Issue): string {
  const tag = i.severity === 'error' ? '[错误]' : '[警告]';
  const loc = i.loc ? `${i.loc.file}${i.loc.line ? `:${i.loc.line}` : ''}` : '';
  return `${tag} ${loc ? `${loc}  ` : ''}${i.where}：${i.message}`;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

/** 根据 assets.yaml 登记的 file 匹配实际存在的素材记录（兼容带不带 media/ 前缀） */
function matchMediaFile(
  assetFile: string,
  byPath: ReadonlyMap<string, MediaFileStat>,
): { mediaPath: string; relOut: string; size: number } | null {
  const clean = normalizePath(assetFile);
  if (!clean) return null;
  const relOut = clean.replace(/^media\//, '');
  const candidates = clean.startsWith('media/') ? [clean, relOut] : [`media/${clean}`, clean];
  for (const cand of candidates) {
    const found = byPath.get(cand);
    if (found) return { mediaPath: found.path, relOut, size: found.size };
  }
  return null;
}

function decideDelivery(
  asset: Asset,
  mode: MediaDeliveryMode,
  size: number | undefined,
  hybridMaxBytes: number,
): 'bundled' | 'remote' {
  if (mode === 'bundled') return 'bundled';
  if (mode === 'remote') return 'remote';
  if (asset.type === 'video') return 'remote';
  if (size !== undefined && size > hybridMaxBytes) return 'remote';
  return 'bundled';
}

export function compileExportBundle(raw: RawProject, options: CompileBundleOptions): CompiledBundleResult {
  const registry = options.registry ?? standardModules;
  const parsed = parseProject(raw, registry);
  const allIssues: Issue[] = [...(options.extraIssues ?? []), ...parsed.issues];
  if (!parsed.bundle || hasErrors(allIssues)) {
    const errs = allIssues.filter((i) => i.severity === 'error').map(formatIssueLine);
    throw new Error(`工程校验未通过（${errs.length} 处错误），请先在检查面板修复：\n${errs.slice(0, 8).join('\n')}`);
  }

  const project = compileProject(parsed.bundle, registry);
  allIssues.push(...validateProject(project, parsed.locate));
  if (hasErrors(allIssues)) {
    const errs = allIssues.filter((i) => i.severity === 'error').map(formatIssueLine);
    throw new Error(`工程校验未通过（${errs.length} 处错误），请先在检查面板修复：\n${errs.slice(0, 8).join('\n')}`);
  }

  const warnings = allIssues.filter((i) => i.severity !== 'error').map(formatIssueLine);
  const contentHash = sha256Hex(canonicalJson(parsed.bundle));

  const byPath = new Map<string, MediaFileStat>();
  for (const f of options.mediaFiles) byPath.set(normalizePath(f.path), f);

  const hybridMaxBytes = options.hybridMaxBytes ?? DEFAULT_HYBRID_MAX_BYTES;
  const entries: Record<string, ExportMediaEntry> = {};
  const bundledAssets: CompiledBundleResult['bundledAssets'] = [];
  const placeholderAssets: string[] = [];
  const missingFiles: string[] = [];
  let hasRemote = false;

  for (const asset of parsed.bundle.assets) {
    if (asset.status === 'placeholder') {
      placeholderAssets.push(asset.id);
      entries[asset.id] = {
        file: normalizePath(asset.file).replace(/^media\//, ''),
        kind: asset.type,
        ...(asset.name ? { name: asset.name } : {}),
        status: 'placeholder',
        ...(asset.note ? { note: asset.note } : {}),
        delivery: options.mediaMode === 'remote' ? 'remote' : 'bundled',
      };
      continue;
    }

    const found = matchMediaFile(asset.file, byPath);
    const size = found?.size;
    const delivery = decideDelivery(asset, options.mediaMode, size, hybridMaxBytes);
    if (delivery === 'remote') hasRemote = true;

    const relOut = found ? found.relOut : normalizePath(asset.file).replace(/^media\//, '');
    entries[asset.id] = {
      file: relOut,
      kind: asset.type,
      ...(asset.name ? { name: asset.name } : {}),
      ...(asset.status ? { status: asset.status } : {}),
      ...(asset.note ? { note: asset.note } : {}),
      delivery,
      ...(size !== undefined ? { size } : {}),
    };

    if (delivery === 'bundled') {
      if (found) {
        bundledAssets.push({ assetId: asset.id, mediaPath: found.mediaPath, relOut: found.relOut, size: found.size });
      } else {
        missingFiles.push(asset.id);
        warnings.push(`[警告] 素材 ${asset.id}（${asset.file}）未找到实体文件，播放器将降级显示`);
      }
    }
  }

  if (options.forbidPlaceholders && placeholderAssets.length > 0) {
    throw new Error(
      `严格发布模式已开启，但工程仍有 ${placeholderAssets.length} 个占位素材：${placeholderAssets.slice(0, 6).join('、')}`,
    );
  }

  const remoteBase = options.remoteBase?.trim().replace(/\/+$/, '');
  if (hasRemote && !remoteBase) {
    warnings.push('[警告] 当前素材模式包含在线素材，但未填写在线素材地址（remoteBase），发布后可在 config.js 中补填');
  }

  const screen = parsed.bundle.manifest.screen ?? { width: 1280, height: 720 };
  const exportBundle: ExportBundle = {
    formatVersion: 1,
    engineVersion: ENGINE_VERSION,
    contentHash,
    builtAt: options.builtAt,
    target: options.target,
    meta: {
      id: parsed.bundle.manifest.id,
      name: options.title?.trim() || parsed.bundle.manifest.name,
      version: options.version?.trim() || parsed.bundle.manifest.version,
      screen: { width: screen.width, height: screen.height },
      ...(options.coverAsset?.trim() ? { coverAsset: options.coverAsset.trim() } : {}),
      ...(options.iconAsset?.trim() ? { iconAsset: options.iconAsset.trim() } : {}),
    },
    bundle: parsed.bundle,
    media: {
      mode: options.mediaMode,
      ...(remoteBase ? { remoteBase } : {}),
      entries,
    },
  };

  return { exportBundle, bundledAssets, placeholderAssets, missingFiles, warnings };
}

/** 纯前端/纯内存导出前体检（与底层存储无关，适用于文件、MySQL+TOS 等任意后端） */
export function inspectBundleReadiness(
  raw: RawProject,
  mediaFiles: readonly MediaFileStat[],
  extraIssues: readonly Issue[] = [],
  registry: readonly ModuleDef[] = standardModules,
): BundleReadiness {
  const parsed = parseProject(raw, registry);
  const issues: Issue[] = [...extraIssues, ...parsed.issues];
  if (parsed.bundle) {
    try {
      const project = compileProject(parsed.bundle, registry);
      issues.push(...validateProject(project, parsed.locate));
    } catch (e) {
      issues.push({ severity: 'error', where: 'project', message: (e as Error).message });
    }
  }

  const byPath = new Map<string, MediaFileStat>();
  for (const f of mediaFiles) byPath.set(normalizePath(f.path), f);

  let placeholderAssets = 0;
  let missingAssets = 0;
  let estimatedMediaBytes = 0;
  const assets = parsed.bundle?.assets ?? [];
  for (const a of assets) {
    if (a.status === 'placeholder') {
      placeholderAssets++;
      continue;
    }
    const found = matchMediaFile(a.file, byPath);
    if (found) estimatedMediaBytes += found.size;
    else missingAssets++;
  }

  const manifest = parsed.bundle?.manifest;
  const screen = manifest?.screen ?? { width: 1280, height: 720 };
  return {
    errors: issues.filter((i) => i.severity === 'error').length,
    warnings: issues.filter((i) => i.severity !== 'error').length,
    totalAssets: assets.length,
    placeholderAssets,
    missingAssets,
    estimatedMediaBytes,
    title: manifest?.name ?? '',
    version: manifest?.version ?? '0.1.0',
    screen: { width: screen.width, height: screen.height },
  };
}
