import { EXPORT_TARGETS, getExportTargetInfo } from '@studio/runtime';
import { compileExport, prepareFromPrecompiled } from './compile.ts';
import {
  computeDesktopWindowSize,
  detectDesktopBuildEnv,
  exportDesktopTauri,
  normalizeIdentifier,
  normalizeSemver,
} from './targets/desktop-tauri.ts';
import { exportDesktopSteam } from './targets/desktop-steam.ts';
import { exportMiniGame, MINIGAME_MAIN_PKG_LIMIT_BYTES } from './targets/minigame.ts';
import { exportWeb } from './targets/web.ts';
import type { ExportOptions, ExportReport } from './types.ts';

export { EXPORT_TARGETS, getExportTargetInfo as getTargetInfo };

export function exportProject(options: ExportOptions): ExportReport {
  const info = getExportTargetInfo(options.target);
  if (!info.available) {
    throw new Error(`目标平台「${info.name}」将在后续阶段实现，当前请先选择已开放的 Web 平台目标`);
  }
  const mediaMode = options.mediaMode ?? info.defaultMediaMode;
  if (!info.supportedMediaModes.includes(mediaMode)) {
    throw new Error(`目标平台「${info.name}」不支持素材模式 ${mediaMode}`);
  }

  const compiled = options.precompiledBundle
    ? prepareFromPrecompiled(options.projectDir, options.precompiledBundle, options.forbidPlaceholders === true)
    : compileExport({
        projectDir: options.projectDir,
        target: options.target,
        mediaMode,
        ...(options.remoteBase !== undefined ? { remoteBase: options.remoteBase } : {}),
        ...(options.hybridMaxBytes !== undefined ? { hybridMaxBytes: options.hybridMaxBytes } : {}),
        ...(options.title !== undefined ? { title: options.title } : {}),
        ...(options.version !== undefined ? { version: options.version } : {}),
        ...(options.coverAsset !== undefined ? { coverAsset: options.coverAsset } : {}),
        ...(options.iconAsset !== undefined ? { iconAsset: options.iconAsset } : {}),
        ...(options.forbidPlaceholders !== undefined ? { forbidPlaceholders: options.forbidPlaceholders } : {}),
      });

  if (options.target === 'web-static' || options.target === 'web-server') {
    return exportWeb(compiled, { ...options, mediaMode });
  }
  if (options.target === 'desktop-tauri') {
    return exportDesktopTauri(compiled, { ...options, mediaMode });
  }
  if (options.target === 'desktop-steam') {
    return exportDesktopSteam(compiled, { ...options, mediaMode });
  }
  if (options.target === 'wechat-game' || options.target === 'douyin-game') {
    return exportMiniGame(compiled, { ...options, target: options.target, mediaMode });
  }
  throw new Error(`未实现的导出目标：${options.target}`);
}

export { compileExport, inspectExportReadiness, prepareFromPrecompiled } from './compile.ts';
export { computeDesktopWindowSize, detectDesktopBuildEnv, normalizeIdentifier, normalizeSemver };
export { MINIGAME_MAIN_PKG_LIMIT_BYTES };
export { startMockGameServer, type MockGameServerOptions, type RunningMockGameServer } from './mock-game-server.ts';
export { createZipFromDir } from './zip.ts';
export type {
  DesktopBuildEnv,
  DesktopExportOptions,
  ExportOptions,
  ExportReadiness,
  ExportReport,
  ExportTargetId,
  ExportTargetInfo,
  MiniGameExportOptions,
  SteamExportOptions,
} from './types.ts';
