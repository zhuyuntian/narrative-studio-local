/**
 * 磁盘工程读取 + 委托 @studio/runtime 完成编译与体检。
 * 也支持直接接收前端传来的预编译 ExportBundle，仅解析需随包复制的素材文件（对接数据库 / .NET 8 架构）。
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, normalize, relative, sep } from 'node:path';
import type { Issue } from '@studio/kernel';
import { formatIssue, readProjectDir } from '@studio/project';
import {
  compileExportBundle,
  inspectBundleReadiness,
  type ExportBundle,
  type ExportTargetId,
  type MediaDeliveryMode,
  type MediaFileStat,
} from '@studio/runtime';
import type { ExportReadiness } from './types.ts';

export interface BundledAssetFile {
  assetId: string;
  /** 工程内的绝对路径 */
  srcAbs: string;
  /** 输出到导出包 media/ 下的相对路径（POSIX 斜杠） */
  relOut: string;
  size: number;
}

export interface CompiledExport {
  exportBundle: ExportBundle;
  filesToBundle: BundledAssetFile[];
  placeholderAssets: string[];
  missingFiles: string[];
  warnings: string[];
}

function scanMediaFiles(projectDir: string): MediaFileStat[] {
  const mediaRoot = join(projectDir, 'media');
  if (!existsSync(mediaRoot)) return [];
  const out: MediaFileStat[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) {
        const rel = relative(projectDir, abs).replace(/\\/g, '/');
        out.push({ path: rel, size: statSync(abs).size });
      }
    }
  };
  walk(mediaRoot);
  return out;
}

function resolveDiskAsset(projectDir: string, file: string): string | null {
  const clean = file.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!clean) return null;
  const candidates = clean.startsWith('media/')
    ? [join(projectDir, clean)]
    : [join(projectDir, 'media', clean), join(projectDir, clean)];
  const rootPrefix = normalize(projectDir) + sep;
  for (const cand of candidates) {
    const abs = normalize(cand);
    if (!abs.startsWith(rootPrefix)) continue;
    if (existsSync(abs) && statSync(abs).isFile()) return abs;
  }
  return null;
}

/** 从预编译的 ExportBundle 构建随包素材清单（服务端无需重跑 YAML 解析与内核校验） */
export function prepareFromPrecompiled(
  projectDir: string,
  exportBundle: ExportBundle,
  forbidPlaceholders = false,
): CompiledExport {
  const filesToBundle: BundledAssetFile[] = [];
  const placeholderAssets: string[] = [];
  const missingFiles: string[] = [];
  const warnings: string[] = [];

  for (const [assetId, entry] of Object.entries(exportBundle.media.entries)) {
    if (entry.status === 'placeholder') {
      placeholderAssets.push(assetId);
      continue;
    }
    if (entry.delivery !== 'bundled') continue;
    const abs = resolveDiskAsset(projectDir, entry.file);
    if (abs) {
      filesToBundle.push({
        assetId,
        srcAbs: abs,
        relOut: entry.file.replace(/^\/+/, '').replace(/^media\//, ''),
        size: statSync(abs).size,
      });
    } else {
      missingFiles.push(assetId);
      warnings.push(`[警告] 素材 ${assetId}（${entry.file}）未在工程目录中找到实体文件，播放器将降级显示`);
    }
  }

  if (forbidPlaceholders && placeholderAssets.length > 0) {
    throw new Error(
      `严格发布模式已开启，但工程仍有 ${placeholderAssets.length} 个占位素材：${placeholderAssets.slice(0, 6).join('、')}`,
    );
  }
  return { exportBundle, filesToBundle, placeholderAssets, missingFiles, warnings };
}

export function compileExport(options: {
  projectDir: string;
  target: ExportTargetId;
  mediaMode: MediaDeliveryMode;
  remoteBase?: string;
  hybridMaxBytes?: number;
  title?: string;
  version?: string;
  coverAsset?: string;
  iconAsset?: string;
  forbidPlaceholders?: boolean;
}): CompiledExport {
  const readIssues: Issue[] = [];
  const raw = readProjectDir(options.projectDir, readIssues);
  if (!raw) {
    const errs = readIssues.filter((i) => i.severity === 'error').map(formatIssue);
    throw new Error(`无法读取工程目录：\n${errs.slice(0, 8).join('\n')}`);
  }
  const mediaFiles = scanMediaFiles(options.projectDir);
  const compiled = compileExportBundle(raw, {
    target: options.target,
    mediaMode: options.mediaMode,
    builtAt: new Date().toISOString(),
    mediaFiles,
    extraIssues: readIssues,
    ...(options.remoteBase !== undefined ? { remoteBase: options.remoteBase } : {}),
    ...(options.hybridMaxBytes !== undefined ? { hybridMaxBytes: options.hybridMaxBytes } : {}),
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.coverAsset !== undefined ? { coverAsset: options.coverAsset } : {}),
    ...(options.iconAsset !== undefined ? { iconAsset: options.iconAsset } : {}),
    ...(options.forbidPlaceholders !== undefined ? { forbidPlaceholders: options.forbidPlaceholders } : {}),
  });

  const filesToBundle: BundledAssetFile[] = [];
  for (const b of compiled.bundledAssets) {
    const abs = resolveDiskAsset(options.projectDir, b.mediaPath);
    if (abs) filesToBundle.push({ assetId: b.assetId, srcAbs: abs, relOut: b.relOut, size: b.size });
  }

  return {
    exportBundle: compiled.exportBundle,
    filesToBundle,
    placeholderAssets: compiled.placeholderAssets,
    missingFiles: compiled.missingFiles,
    warnings: compiled.warnings,
  };
}

/** 导出前快速体检（CLI / 磁盘模式使用） */
export function inspectExportReadiness(projectDir: string): ExportReadiness {
  const issues: Issue[] = [];
  const raw = readProjectDir(projectDir, issues);
  if (!raw) {
    return {
      errors: Math.max(1, issues.filter((i) => i.severity === 'error').length),
      warnings: issues.filter((i) => i.severity !== 'error').length,
      totalAssets: 0,
      placeholderAssets: 0,
      missingAssets: 0,
      estimatedMediaBytes: 0,
      title: '',
      version: '0.1.0',
      screen: { width: 1280, height: 720 },
    };
  }
  return inspectBundleReadiness(raw, scanMediaFiles(projectDir), issues);
}
