/**
 * Web 与桌面壳共用的前端舞台组装（播放器 dist + 标题替换 + bundle.json + config.js + 随包素材）。
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { REPO_ROOT } from '@studio/project';
import type { ExportBundle, GameServerConfig } from '@studio/runtime';
import type { CompiledExport } from '../compile.ts';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function ensurePlayerDist(customDist?: string): string {
  if (customDist) {
    if (!existsSync(join(customDist, 'index.html'))) {
      throw new Error(`指定的播放器目录缺少 index.html：${customDist}`);
    }
    return customDist;
  }
  const distDir = join(REPO_ROOT, 'apps', 'player', 'dist');
  if (!existsSync(join(distDir, 'index.html'))) {
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    execFileSync(pnpm, ['--filter', '@studio/player', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
  }
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error('构建独立播放器 @studio/player 失败，未找到 dist/index.html');
  }
  return distDir;
}

export function dirSizeBytes(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(abs);
    else if (entry.isFile()) total += statSync(abs).size;
  }
  return total;
}

export function buildRuntimeConfigObject(
  remoteBase: string | undefined,
  gameServer?: GameServerConfig,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  const cfg: Record<string, unknown> = { ...(extra ?? {}) };
  if (remoteBase) cfg.mediaBase = remoteBase;
  if (gameServer?.apiBase?.trim()) {
    cfg.apiBase = gameServer.apiBase.trim().replace(/\/+$/, '');
    if (gameServer.gameId?.trim()) cfg.gameId = gameServer.gameId.trim();
    if (gameServer.authMode) cfg.authMode = gameServer.authMode;
    if (gameServer.enableCloudSave !== undefined) cfg.enableCloudSave = gameServer.enableCloudSave;
    if (gameServer.enableTelemetry !== undefined) cfg.enableTelemetry = gameServer.enableTelemetry;
    if (gameServer.freeChapters && gameServer.freeChapters.length > 0) cfg.freeChapters = gameServer.freeChapters;
  }
  return cfg;
}

export function makeConfigJs(remoteBase: string | undefined, gameServer?: GameServerConfig): string {
  const cfg = buildRuntimeConfigObject(remoteBase, gameServer);
  return [
    '// 叙事工坊 · 运行时配置（可直接修改，刷新页面生效，无需重新打包）',
    '// mediaBase：在线素材服务或 CDN 地址；apiBase：游戏运行服地址（留空则纯本地单机运行）',
    `window.STUDIO_CONFIG = ${JSON.stringify(cfg, null, 2)};`,
    '',
  ].join('\n');
}

/** 在工程目录中定位自定义应用图标实体文件 */
export function resolveCustomIconFile(projectDir: string, exportBundle: ExportBundle): string | null {
  const iconId = exportBundle.meta.iconAsset;
  if (!iconId) return null;
  const entry = exportBundle.media.entries[iconId];
  if (!entry || entry.status === 'placeholder') return null;
  const clean = entry.file.replace(/^\/+/, '').replace(/\\/g, '/');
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

/** 若存在远端素材，生成 remote-media-manifest.json 供发布人员一键对照上传到游戏 CDN / 对象存储 */
export function writeRemoteMediaManifest(compiled: CompiledExport, outDir: string): string | undefined {
  const remoteEntries = Object.entries(compiled.exportBundle.media.entries).filter(
    ([, e]) => e.delivery === 'remote' && e.status !== 'placeholder',
  );
  if (remoteEntries.length === 0) return undefined;
  const files = remoteEntries.map(([assetId, e]) => ({
    assetId,
    kind: e.kind,
    ...(e.name ? { name: e.name } : {}),
    relPath: e.file,
    ...(e.size !== undefined ? { size: e.size } : {}),
  }));
  const totalRemoteBytes = files.reduce((sum, f) => sum + (f.size ?? 0), 0);
  const manifest = {
    formatVersion: 1,
    target: compiled.exportBundle.target,
    gameId: compiled.exportBundle.meta.id,
    version: compiled.exportBundle.meta.version,
    contentHash: compiled.exportBundle.contentHash,
    mediaBase: compiled.exportBundle.media.remoteBase ?? '',
    totalRemoteFiles: files.length,
    totalRemoteBytes,
    note: '请将以下文件按 relPath 上传到你的游戏 CDN / 对象存储对应目录，并确保 config.js 中的 mediaBase 指向其根地址。',
    files,
  };
  const fileName = 'remote-media-manifest.json';
  writeFileSync(join(outDir, fileName), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return fileName;
}

/** 将播放器、bundle.json、config.js、可选自定义图标与随包素材写入目标静态目录 */
export function assemblePlayerWebDir(
  compiled: CompiledExport,
  webDir: string,
  playerDistDir?: string,
  gameServer?: GameServerConfig,
  projectDir?: string,
): void {
  const playerDist = ensurePlayerDist(playerDistDir);
  mkdirSync(webDir, { recursive: true });
  cpSync(playerDist, webDir, { recursive: true });

  const indexPath = join(webDir, 'index.html');
  let html = readFileSync(indexPath, 'utf8').replace(
    /<title>.*?<\/title>/,
    `<title>${escapeHtml(compiled.exportBundle.meta.name)}</title>`,
  );

  // 可选自定义 Web favicon
  if (projectDir) {
    const iconAbs = resolveCustomIconFile(projectDir, compiled.exportBundle);
    if (iconAbs) {
      const ext = extname(iconAbs).toLowerCase() || '.png';
      const iconName = `favicon${ext}`;
      copyFileSync(iconAbs, join(webDir, iconName));
      html = html.replace('</head>', `    <link rel="icon" href="./${iconName}" />\n  </head>`);
    }
  }
  writeFileSync(indexPath, html, 'utf8');

  writeFileSync(join(webDir, 'bundle.json'), JSON.stringify(compiled.exportBundle), 'utf8');
  writeFileSync(join(webDir, 'config.js'), makeConfigJs(compiled.exportBundle.media.remoteBase, gameServer), 'utf8');

  for (const file of compiled.filesToBundle) {
    const dest = join(webDir, 'media', ...file.relOut.split('/'));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file.srcAbs, dest);
  }
}
