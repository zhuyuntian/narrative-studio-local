/**
 * 原生小游戏平台目标适配器（微信小游戏 wechat-game / 抖音小游戏 douyin-game）：
 * - 生成可直接导入微信开发者工具 / 抖音开发者工具的标准工程包
 * - 复用纯 JS 运行壳（@studio/minigame-shell/dist/runtime.js），零 DOM 依赖
 * - 自动根据工程画面比例设置 deviceOrientation（portrait / landscape）
 * - 内置 4MB 主包体积预警与远端素材 HTTPS 校验
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '@studio/project';
import type { CompiledExport } from '../compile.ts';
import type { ExportOptions, ExportReport } from '../types.ts';
import { createZipFromDir } from '../zip.ts';
import { buildRuntimeConfigObject, dirSizeBytes, writeRemoteMediaManifest } from './web-common.ts';

export const MINIGAME_MAIN_PKG_LIMIT_BYTES = 4 * 1024 * 1024; // 4 MB

function ensureMiniGameRuntime(customPath?: string): string {
  if (customPath) {
    if (!existsSync(customPath)) throw new Error(`指定的小游戏运行壳不存在：${customPath}`);
    return customPath;
  }
  const runtimePath = join(REPO_ROOT, 'packages', 'minigame-shell', 'dist', 'runtime.js');
  if (!existsSync(runtimePath)) {
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    execFileSync(pnpm, ['--filter', '@studio/minigame-shell', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
  }
  if (!existsSync(runtimePath)) {
    throw new Error('构建小游戏运行壳 @studio/minigame-shell 失败，未找到 dist/runtime.js');
  }
  return runtimePath;
}

export function exportMiniGame(
  compiled: CompiledExport,
  options: ExportOptions & { target: 'wechat-game' | 'douyin-game' },
): ExportReport {
  const isWechat = options.target === 'wechat-game';
  const platformKey = isWechat ? 'wechat' : 'douyin';
  const platformName = isWechat ? '微信小游戏' : '抖音小游戏';
  const devtoolsName = isWechat ? '微信开发者工具' : '抖音开发者工具';

  const runtimeJsPath = ensureMiniGameRuntime(options.minigameRuntimePath);
  const { outDir } = options;

  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // 1. 复制预编译的小游戏运行壳（含内核 + 玩法模块 + 运行时 + Canvas 2D 渲染器）
  copyFileSync(runtimeJsPath, join(outDir, 'runtime.js'));

  // 2. 写入内容包（CommonJS 导出，小游戏 require 同步零开销读取）
  writeFileSync(join(outDir, 'bundle.js'), `module.exports = ${JSON.stringify(compiled.exportBundle)};\n`, 'utf8');

  // 3. 写入运行时配置（可直接在开发者工具里修改 mediaBase 与 apiBase，无需重新导出）
  const remoteBase = compiled.exportBundle.media.remoteBase ?? '';
  const mgCfg = buildRuntimeConfigObject(remoteBase || undefined, options.gameServer, { platform: platformKey });
  writeFileSync(
    join(outDir, 'config.js'),
    [
      `// ${platformName} · 运行时配置（可直接修改，无需重新导出）`,
      '// mediaBase：远端 HTTPS 素材地址；apiBase：游戏运行服地址（需在后台配置为合法域名）',
      `module.exports = ${JSON.stringify(mgCfg, null, 2)};`,
      '',
    ].join('\n'),
    'utf8',
  );

  // 4. 写入小游戏入口 game.js
  writeFileSync(
    join(outDir, 'game.js'),
    [
      `// ${compiled.exportBundle.meta.name} (${platformName} 入口)`,
      "const { bootMiniGame } = require('./runtime.js');",
      "const bundle = require('./bundle.js');",
      "const config = require('./config.js');",
      '',
      'bootMiniGame(bundle, config).catch((err) => {',
      '  console.error("[narrative_studio] 启动失败：", err);',
      '});',
      '',
    ].join('\n'),
    'utf8',
  );

  // 5. 写入 game.json（根据工程画面尺寸自动选择横竖屏）
  const { width, height } = compiled.exportBundle.meta.screen;
  const deviceOrientation = height >= width ? 'portrait' : 'landscape';
  const gameJson = {
    deviceOrientation,
    showStatusBar: false,
    networkTimeout: {
      request: 15000,
      downloadFile: 30000,
    },
  };
  writeFileSync(join(outDir, 'game.json'), JSON.stringify(gameJson, null, 2) + '\n', 'utf8');

  // 6. 写入 project.config.json（微信 / 抖音开发者工具识别）
  const appId = options.minigame?.appId?.trim() || (isWechat ? 'touristappid' : 'testAppId');
  const projectConfig = isWechat
    ? {
        description: `${compiled.exportBundle.meta.name} - 由叙事工坊导出`,
        appid: appId,
        projectname: compiled.exportBundle.meta.name,
        compileType: 'game',
        setting: {
          urlCheck: true,
          es6: false,
          postcss: false,
          minified: false,
          enhance: false,
        },
        condition: {},
      }
    : {
        appid: appId,
        projectname: compiled.exportBundle.meta.name,
        compileType: 'game',
        setting: {
          urlCheck: true,
          es6: false,
          minified: false,
          postcss: false,
        },
      };
  writeFileSync(join(outDir, 'project.config.json'), JSON.stringify(projectConfig, null, 2) + '\n', 'utf8');

  // 7. hybrid 模式下复制随包小素材，并写出远端上传清单
  for (const file of compiled.filesToBundle) {
    const dest = join(outDir, 'media', ...file.relOut.split('/'));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file.srcAbs, dest);
  }
  const remoteManifestFile = writeRemoteMediaManifest(compiled, outDir);

  // 8. 校验 HTTPS 域名与 4MB 主包体积上限
  const warnings = [...compiled.warnings];
  const remoteFiles = Object.values(compiled.exportBundle.media.entries).filter(
    (e) => e.delivery === 'remote' && e.status !== 'placeholder',
  ).length;

  if (remoteFiles > 0) {
    if (!remoteBase) {
      warnings.push(`[警告] ${platformName}有 ${remoteFiles} 个远端素材未配置 HTTPS 地址，请导出后在 config.js 填写 mediaBase`);
    } else if (!/^https:\/\//i.test(remoteBase)) {
      warnings.push(`[警告] ${platformName}正式提审要求素材地址必须为 HTTPS（当前为 ${remoteBase}），且需在平台后台配置合法域名`);
    }
  }

  // 9. 写入导入说明
  writeFileSync(
    join(outDir, '小游戏导入说明.md'),
    [
      `# ${compiled.exportBundle.meta.name} · ${platformName}导入说明`,
      '',
      `- 平台：${platformName}`,
      `- AppID：\`${appId}\`${appId === 'touristappid' || appId === 'testAppId' ? '（当前为测试号占位，正式提审前请替换为真实 AppID）' : ''}`,
      `- 屏幕方向：\`${deviceOrientation}\`（根据工程画面 ${width}×${height} 自动设置）`,
      `- 素材模式：\`${compiled.exportBundle.media.mode}\`（随包 ${compiled.filesToBundle.length} 个，远端 ${remoteFiles} 个）`,
      '',
      `## 导入 ${devtoolsName}`,
      '',
      `1. 打开 **${devtoolsName}** → 选择「导入项目」→ 选中本目录。`,
      '2. 若需调整远端素材地址，直接修改本目录下的 `config.js` 中的 `mediaBase`。',
      `3. 正式发布前，请确保在${platformName}公众平台/开发者后台将 \`mediaBase\` 域名加入合法 \`downloadFile\` / \`request\` 域名白名单，且必须使用 **HTTPS**。`,
      '4. 微信/抖音小游戏主包体积限制为 **4 MB**；视频素材默认走远端加载，如图片较多导致主包接近 4 MB，建议切换为「全量在线」模式或拆分为小游戏分包。',
      '',
    ].join('\n'),
    'utf8',
  );

  const totalBytes = dirSizeBytes(outDir);
  if (totalBytes > MINIGAME_MAIN_PKG_LIMIT_BYTES) {
    const mb = (totalBytes / (1024 * 1024)).toFixed(2);
    warnings.push(`[警告] 当前小游戏工程包体积为 ${mb} MB，已超过微信/抖音 4 MB 主包限制，建议切换为「全量在线（remote）」素材模式`);
  }

  let zipPath: string | undefined;
  if (options.zip) {
    zipPath = `${outDir}.zip`;
    createZipFromDir(outDir, zipPath);
  }

  return {
    target: options.target,
    outDir,
    ...(zipPath ? { zipPath } : {}),
    contentHash: compiled.exportBundle.contentHash,
    title: compiled.exportBundle.meta.name,
    version: compiled.exportBundle.meta.version,
    mediaMode: compiled.exportBundle.media.mode,
    bundledFiles: compiled.filesToBundle.length,
    remoteFiles,
    ...(remoteManifestFile ? { remoteManifestFile } : {}),
    placeholderAssets: compiled.placeholderAssets,
    missingFiles: compiled.missingFiles,
    totalBytes,
    warnings,
  };
}
