/**
 * 命令行导出工具：
 * pnpm project:export <工程目录> --target web-static [--media bundled|remote|hybrid] [--remote-base <url>] [--out <目录>] [--zip]
 */
import { basename, resolve } from 'node:path';
import { parseArgs } from '@studio/project';
import type { MediaDeliveryMode } from '@studio/runtime';
import { exportProject, type ExportTargetId } from './index.ts';

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const rawDir = args.positional([
    '--target',
    '--media',
    '--remote-base',
    '--out',
    '--title',
    '--version',
    '--identifier',
    '--appid',
    '--steam-appid',
    '--steam-depotid',
    '--steam-branch',
  ]);
  if (!rawDir) {
    console.error(
      '用法：pnpm project:export <工程目录> [--target web-static|web-server|desktop-tauri|desktop-steam|wechat-game|douyin-game] [--media bundled|remote|hybrid] [--remote-base <url>] [--identifier <应用标识>] [--appid <小游戏AppID>] [--steam-appid <数字>] [--steam-depotid <数字>] [--steam-branch <分支>] [--require-steam] [--build-installer] [--out <输出目录>] [--zip]',
    );
    process.exit(1);
  }

  const projectDir = resolve(rawDir);
  const target = (args.value('--target') ?? 'web-static') as ExportTargetId;
  const mediaMode = args.value('--media') as MediaDeliveryMode | undefined;
  const remoteBase = args.value('--remote-base');
  const title = args.value('--title');
  const version = args.value('--version');
  const identifier = args.value('--identifier');
  const appId = args.value('--appid');
  const steamAppIdRaw = args.value('--steam-appid');
  const steamDepotIdRaw = args.value('--steam-depotid');
  const steamBranch = args.value('--steam-branch');
  const requireSteam = args.flag('--require-steam');
  const buildInstaller = args.flag('--build-installer');
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const outDir = resolve(args.value('--out') ?? resolve(projectDir, '.exports', `${basename(projectDir)}-${target}-${stamp}`));
  const zip = args.flag('--zip');
  const forbidPlaceholders = args.flag('--strict');

  const steamAppId = steamAppIdRaw ? Number(steamAppIdRaw) : undefined;
  const steamDepotId = steamDepotIdRaw ? Number(steamDepotIdRaw) : undefined;

  const report = exportProject({
    projectDir,
    target,
    outDir,
    ...(mediaMode ? { mediaMode } : {}),
    ...(remoteBase ? { remoteBase } : {}),
    ...(title ? { title } : {}),
    ...(version ? { version } : {}),
    ...(identifier || buildInstaller ? { desktop: { ...(identifier ? { identifier } : {}), buildInstaller } } : {}),
    ...(steamAppId || steamDepotId || steamBranch || requireSteam
      ? {
          steam: {
            ...(steamAppId ? { appId: steamAppId } : {}),
            ...(steamDepotId ? { depotId: steamDepotId } : {}),
            ...(steamBranch ? { branch: steamBranch } : {}),
            requireSteam,
          },
        }
      : {}),
    ...(appId ? { minigame: { appId } } : {}),
    forbidPlaceholders,
    zip,
  });

  const mb = (report.totalBytes / (1024 * 1024)).toFixed(2);
  console.log(`导出完成：${report.title} v${report.version}`);
  console.log(`  目标平台：${report.target}`);
  console.log(`  内容指纹：${report.contentHash.slice(0, 16)}`);
  console.log(`  素材模式：${report.mediaMode}（随包 ${report.bundledFiles} 个，在线 ${report.remoteFiles} 个）`);
  console.log(`  输出目录：${report.outDir}（${mb} MB）`);
  if (report.zipPath) console.log(`  压缩包：  ${report.zipPath}`);
  if (report.warnings.length) {
    console.log(`\n提示（${report.warnings.length} 条）：`);
    for (const w of report.warnings) console.log(`  ${w}`);
  }
}

main();
