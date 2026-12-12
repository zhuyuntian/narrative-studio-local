/**
 * Steam 桌面发行包（Windows / macOS · Tauri v2 + Steamworks SDK）目标适配器：
 * - 基于 Tauri v2 生成支持 Steamworks（成就联动、可选 DRM 重启检测）的桌面工程
 * - 自动将工程全部结局与章节通关映射为 Steam 成就（写入 bundle.json 与 steam/achievements.csv）
 * - 生成 SteamPipe VDF（app_build_*.vdf / depot_build_*.vdf）、steam_appid.txt、一键构建与上传脚本
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractSteamAchievements, type SteamAchievementDef } from '@studio/runtime';
import type { CompiledExport } from '../compile.ts';
import type { ExportOptions, ExportReport } from '../types.ts';
import { createZipFromDir } from '../zip.ts';
import {
  cargoPackageName,
  computeDesktopWindowSize,
  detectDesktopBuildEnv,
  normalizeIdentifier,
  normalizeSemver,
  writeTauriIcons,
} from './desktop-tauri.ts';
import {
  assemblePlayerWebDir,
  dirSizeBytes,
  resolveCustomIconFile,
  writeRemoteMediaManifest,
} from './web-common.ts';

function csvEscape(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function buildAchievementsCsv(items: readonly SteamAchievementDef[]): string {
  const header = ['API Name', '类型', '内部来源', '默认显示名'].join(',');
  const rows = items.map((a) =>
    [a.apiName, a.kind === 'end' ? '结局' : '章节通关', a.sourceKey, a.label].map(csvEscape).join(','),
  );
  // UTF-8 BOM，Excel 直接打开不乱码
  return '\uFEFF' + [header, ...rows].join('\r\n') + '\r\n';
}

function writeSteamTauriProject(
  outDir: string,
  meta: {
    id: string;
    name: string;
    version: string;
    identifier: string;
    screen: { width: number; height: number };
    appId: number;
    depotId: number;
    branch: string;
    requireSteam: boolean;
    achievements: readonly SteamAchievementDef[];
    customIconAbs?: string | null;
  },
): void {
  const tauriDir = join(outDir, 'src-tauri');
  const srcDir = join(tauriDir, 'src');
  const capDir = join(tauriDir, 'capabilities');
  const iconsDir = join(tauriDir, 'icons');
  const steamDir = join(outDir, 'steam');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(capDir, { recursive: true });
  mkdirSync(iconsDir, { recursive: true });
  mkdirSync(steamDir, { recursive: true });

  const pkgName = cargoPackageName(meta.id);
  const semver = normalizeSemver(meta.version);
  const win = computeDesktopWindowSize(meta.screen);

  // 1. Cargo.toml（通过 feature `steam-sdk` 可选链接 Valve Steamworks SDK）
  writeFileSync(
    join(tauriDir, 'Cargo.toml'),
    [
      '[package]',
      `name = "${pkgName}"`,
      `version = "${semver}"`,
      `description = "${meta.name.replace(/"/g, '\\"')} (Steam Edition)"`,
      'edition = "2021"',
      '',
      '[lib]',
      `name = "${pkgName}_lib"`,
      'crate-type = ["staticlib", "cdylib", "rlib"]',
      '',
      '[features]',
      'default = []',
      '# 放入 Valve Steamworks SDK 后使用 --features steam-sdk 构建即可启用原生 Steam 成就与 DRM',
      'steam-sdk = ["dep:steamworks"]',
      '',
      '[build-dependencies]',
      'tauri-build = { version = "2", features = [] }',
      '',
      '[dependencies]',
      'tauri = { version = "2", features = [] }',
      'serde = { version = "1", features = ["derive"] }',
      'serde_json = "1"',
      'steamworks = { version = "0.11", optional = true }',
      '',
      '[profile.release]',
      'panic = "abort"',
      'codegen-units = 1',
      'lto = true',
      'opt-level = "s"',
      'strip = true',
      '',
    ].join('\n'),
    'utf8',
  );

  // 2. build.rs
  writeFileSync(join(tauriDir, 'build.rs'), 'fn main() {\n    tauri_build::build()\n}\n', 'utf8');

  // 3. tauri.conf.json
  const tauriConf = {
    $schema: 'https://schema.tauri.app/config/2',
    productName: meta.name,
    version: semver,
    identifier: meta.identifier,
    build: { frontendDist: '../web' },
    app: {
      windows: [
        {
          label: 'main',
          title: meta.name,
          width: win.width,
          height: win.height,
          minWidth: win.minWidth,
          minHeight: win.minHeight,
          resizable: true,
          center: true,
        },
      ],
      security: { csp: null },
    },
    bundle: {
      active: true,
      targets: 'all',
      icon: ['icons/icon.ico', 'icons/icon.png'],
    },
  };
  writeFileSync(join(tauriDir, 'tauri.conf.json'), JSON.stringify(tauriConf, null, 2) + '\n', 'utf8');

  // 4. capabilities/default.json
  writeFileSync(
    join(capDir, 'default.json'),
    JSON.stringify(
      {
        $schema: '../gen/schemas/desktop-schema.json',
        identifier: 'default',
        description: 'Narrative Studio Steam 播放器默认权限',
        windows: ['main'],
        permissions: ['core:default', 'core:window:allow-set-fullscreen', 'core:window:allow-is-fullscreen'],
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  // 5. src/main.rs
  writeFileSync(
    join(srcDir, 'main.rs'),
    ['#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]', '', 'fn main() {', `    ${pkgName}_lib::run();`, '}', ''].join('\n'),
    'utf8',
  );

  // 6. src/lib.rs（系统目录原子存档 + 全屏/退出 + Steamworks 成就解锁与 DRM 校验）
  writeFileSync(
    join(srcDir, 'lib.rs'),
    [
      'use std::fs;',
      'use std::path::PathBuf;',
      'use tauri::Manager;',
      '',
      `const STEAM_APP_ID: u32 = ${meta.appId};`,
      `const REQUIRE_STEAM: bool = ${meta.requireSteam ? 'true' : 'false'};`,
      '',
      '#[cfg(feature = "steam-sdk")]',
      'struct SteamHolder {',
      '    client: steamworks::Client,',
      '}',
      '',
      'fn safe_key_file(app: &tauri::AppHandle, key: &str) -> Result<PathBuf, String> {',
      '    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("saves");',
      '    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;',
      '    let sanitized: String = key',
      '        .chars()',
      '        .map(|c| if c.is_ascii_alphanumeric() || c == \'_\' || c == \'-\' { c } else { \'_\' })',
      '        .collect();',
      '    Ok(dir.join(format!("{}.json", sanitized)))',
      '}',
      '',
      '#[tauri::command]',
      'fn studio_store_get(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {',
      '    let path = safe_key_file(&app, &key)?;',
      '    if !path.exists() { return Ok(None); }',
      '    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())',
      '}',
      '',
      '#[tauri::command]',
      'fn studio_store_set(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {',
      '    let path = safe_key_file(&app, &key)?;',
      '    let tmp = path.with_extension("json.tmp");',
      '    fs::write(&tmp, value).map_err(|e| e.to_string())?;',
      '    fs::rename(&tmp, &path).map_err(|e| e.to_string())',
      '}',
      '',
      '#[tauri::command]',
      'fn studio_store_remove(app: tauri::AppHandle, key: String) -> Result<(), String> {',
      '    let path = safe_key_file(&app, &key)?;',
      '    if path.exists() { fs::remove_file(path).map_err(|e| e.to_string())?; }',
      '    Ok(())',
      '}',
      '',
      '#[tauri::command]',
      'fn studio_toggle_fullscreen(window: tauri::Window) -> Result<(), String> {',
      '    let fs_now = window.is_fullscreen().unwrap_or(false);',
      '    window.set_fullscreen(!fs_now).map_err(|e| e.to_string())',
      '}',
      '',
      '#[tauri::command]',
      'fn studio_quit(app: tauri::AppHandle) {',
      '    app.exit(0);',
      '}',
      '',
      '#[tauri::command]',
      'fn studio_steam_unlock_achievement(app: tauri::AppHandle, api_name: String) -> Result<bool, String> {',
      '    #[cfg(feature = "steam-sdk")]',
      '    {',
      '        if let Some(holder) = app.try_state::<SteamHolder>() {',
      '            let stats = holder.client.user_stats();',
      '            let ach = stats.achievement(&api_name);',
      '            ach.set().map_err(|_| format!("设置 Steam 成就失败: {}", api_name))?;',
      '            stats.store_stats().map_err(|_| "提交 Steam 成就状态失败".to_string())?;',
      '            return Ok(true);',
      '        }',
      '        return Ok(false);',
      '    }',
      '    #[cfg(not(feature = "steam-sdk"))]',
      '    {',
      '        let _ = (&app, &api_name);',
      '        Ok(false)',
      '    }',
      '}',
      '',
      '#[cfg_attr(mobile, tauri::mobile_entry_point)]',
      'pub fn run() {',
      '    #[cfg(feature = "steam-sdk")]',
      '    if REQUIRE_STEAM && steamworks::restart_app_if_necessary(steamworks::AppId(STEAM_APP_ID)) {',
      '        return;',
      '    }',
      '',
      '    let mut builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![',
      '        studio_store_get,',
      '        studio_store_set,',
      '        studio_store_remove,',
      '        studio_toggle_fullscreen,',
      '        studio_quit,',
      '        studio_steam_unlock_achievement,',
      '    ]);',
      '',
      '    #[cfg(feature = "steam-sdk")]',
      '    {',
      '        builder = builder.setup(|app| {',
      '            if let Ok((client, single)) = steamworks::Client::init_app(STEAM_APP_ID) {',
      '                app.manage(SteamHolder { client });',
      '                std::thread::spawn(move || loop {',
      '                    single.run_callbacks();',
      '                    std::thread::sleep(std::time::Duration::from_millis(50));',
      '                });',
      '            } else if REQUIRE_STEAM {',
      '                return Err("请通过 Steam 客户端启动本游戏".into());',
      '            }',
      '            Ok(())',
      '        });',
      '    }',
      '',
      '    #[cfg(not(feature = "steam-sdk"))]',
      '    let _ = (STEAM_APP_ID, REQUIRE_STEAM);',
      '',
      '    builder',
      '        .run(tauri::generate_context!())',
      '        .expect("error while running narrative studio steam app");',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 7. 应用图标（优先使用用户指定的 PNG，否则默认图标）
  writeTauriIcons(iconsDir, meta.customIconAbs);

  // 8. steam_appid.txt（开发与本地直连 Steam 客户端调试用，SteamPipe 上传脚本会自动排除）
  writeFileSync(join(outDir, 'steam_appid.txt'), `${meta.appId}\n`, 'utf8');
  writeFileSync(join(tauriDir, 'steam_appid.txt'), `${meta.appId}\n`, 'utf8');

  // 9. SteamPipe VDF 与成就对照 CSV
  const appVdf = `app_build_${meta.appId}.vdf`;
  const depotVdf = `depot_build_${meta.depotId}.vdf`;
  writeFileSync(
    join(steamDir, appVdf),
    [
      '"AppBuild"',
      '{',
      `\t"AppID" "${meta.appId}"`,
      `\t"Desc" "${meta.name.replace(/"/g, '')} v${semver}"`,
      '\t"BuildOutput" "./output"',
      '\t"ContentRoot" "../dist-steam"',
      `\t"SetLive" "${meta.branch}"`,
      '\t"Depots"',
      '\t{',
      `\t\t"${meta.depotId}" "${depotVdf}"`,
      '\t}',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(steamDir, depotVdf),
    [
      '"DepotBuild"',
      '{',
      `\t"DepotID" "${meta.depotId}"`,
      '\t"FileMapping"',
      '\t{',
      '\t\t"LocalPath" "*"',
      '\t\t"DepotPath" "."',
      '\t\t"Recursive" "1"',
      '\t}',
      '\t"FileExclusion" "*.pdb"',
      '\t"FileExclusion" "steam_appid.txt"',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(join(steamDir, 'achievements.csv'), buildAchievementsCsv(meta.achievements), 'utf8');

  writeFileSync(
    join(steamDir, 'upload-steam.ps1'),
    [
      'param(',
      '  [Parameter(Mandatory = $true)][string]$SteamUser,',
      '  [string]$SteamCmd = "steamcmd"',
      ')',
      '$ErrorActionPreference = "Stop"',
      `$vdf = Join-Path $PSScriptRoot "${appVdf}"`,
      '& $SteamCmd +login $SteamUser +run_app_build $vdf +quit',
      '',
    ].join('\n'),
    'utf8',
  );

  // 10. 一键构建并整理 dist-steam 绿色发行目录脚本
  writeFileSync(
    join(outDir, 'build-steam.ps1'),
    [
      'param(',
      '  [switch]$WithSteamSdk   # 放入 Steamworks SDK 后加此开关启用原生 Steam 成就与 DRM',
      ')',
      '$ErrorActionPreference = "Stop"',
      '$tauri = Join-Path $PSScriptRoot "src-tauri"',
      '$dist = Join-Path $PSScriptRoot "dist-steam"',
      'Set-Location $tauri',
      'if ($WithSteamSdk) {',
      '  cargo tauri build --no-bundle -- --features steam-sdk',
      '} else {',
      '  cargo tauri build --no-bundle',
      '}',
      'if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }',
      'New-Item -ItemType Directory -Force $dist | Out-Null',
      `Copy-Item (Join-Path $tauri "target\\release\\${pkgName}.exe") (Join-Path $dist "${meta.id}.exe")`,
      '$dll = Join-Path $tauri "steam_api64.dll"',
      'if (Test-Path $dll) { Copy-Item $dll $dist }',
      'Write-Host "Steam 绿色发行包已就绪：$dist" -ForegroundColor Green',
      'Write-Host "运行 .\\steam\\upload-steam.ps1 -SteamUser <你的Steam构建账号> 即可通过 SteamPipe 上传。" -ForegroundColor Cyan',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, 'Steam上架与发布说明.md'),
    [
      `# ${meta.name} · Steam 发行包发布说明`,
      '',
      `- **Steam AppID**：\`${meta.appId}\`${meta.appId === 480 ? '（当前为 Valve Spacewar 测试号，正式上架请替换为你的真实 AppID）' : ''}`,
      `- **DepotID**：\`${meta.depotId}\``,
      `- **默认推送分支**：\`${meta.branch}\``,
      `- **版本号**：\`${semver}\` · 应用标识：\`${meta.identifier}\``,
      `- **自动映射成就数**：${meta.achievements.length} 项（明细见 \`steam/achievements.csv\`）`,
      `- **强制 Steam 启动（DRM）**：${meta.requireSteam ? '已开启' : '未开启'}`,
      '',
      '## 1. 构建绿色发行包（dist-steam/）',
      '',
      '- **快速自测（无需下载 Valve SDK）**：运行 `.\\build-steam.ps1`，即可产出 `dist-steam/` 离线可执行文件。',
      '- **正式 Steam 版（含原生 Steam 成就弹窗与 DRM）**：',
      '  1. 从 Steamworks Partner 后台下载 Steamworks SDK，将 `redistributable_bin/win64/steam_api64.dll` 放到 `src-tauri/` 目录；',
      '  2. 运行 `.\\build-steam.ps1 -WithSteamSdk`。',
      '',
      '## 2. 通过 SteamPipe 上传到 Steamworks',
      '',
      '```powershell',
      '.\\steam\\upload-steam.ps1 -SteamUser <你的Steam构建账号>',
      '```',
      '',
      '## 3. Steamworks 后台 · Steam Auto-Cloud（云存档）配置',
      '',
      '在 Steamworks Partner → 应用管理 → Steam 云 → Auto-Cloud 中添加以下规则：',
      '',
      '| 平台 | Root（根目录） | Subdirectory（子目录） | Pattern（通配符） |',
      '|---|---|---|---|',
      `| Windows | \`WinAppDataRoaming\` | \`${meta.identifier}/saves\` | \`*.json\` |`,
      `| macOS | \`MacAppSupport\` | \`${meta.identifier}/saves\` | \`*.json\` |`,
      '',
      '## 4. Steamworks 后台 · 成就配置',
      '',
      '打开 `steam/achievements.csv`，按表中的 `API Name` 在 Steamworks 后台创建对应成就。玩家在游戏中通关章节或达成结局时会自动解锁。',
      '',
      '## 5. 键盘与手柄（Steam Deck）操作说明',
      '',
      '- **推进 / 确认选项**：鼠标点击 / `Enter` / `Space` / 手柄 `A`',
      '- **切换选项**：`↑` `↓` / `W` `S` / `1–9` 快捷键 / 手柄方向键或左摇杆',
      '- **章节菜单**：`Tab` / `M` / 手柄 `Y` 或 `View`',
      '- **游戏设置 / 返回**：`Esc` / 手柄 `Start` 或 `B`',
      '- **全屏切换**：`F11`',
      '',
    ].join('\n'),
    'utf8',
  );
}

export function exportDesktopSteam(compiled: CompiledExport, options: ExportOptions): ExportReport {
  const { outDir } = options;
  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const appId =
    options.steam?.appId && Number.isInteger(options.steam.appId) && options.steam.appId > 0
      ? options.steam.appId
      : 480;
  const depotId =
    options.steam?.depotId && Number.isInteger(options.steam.depotId) && options.steam.depotId > 0
      ? options.steam.depotId
      : appId + 1;
  const branch = options.steam?.branch?.trim() || 'beta';
  const requireSteam = options.steam?.requireSteam === true;
  const identifier = normalizeIdentifier(options.desktop?.identifier, compiled.exportBundle.meta.id);

  // 自动提取结局与章节通关作为 Steam 成就映射，写入 bundle.json
  const achievements = extractSteamAchievements(compiled.exportBundle.bundle);
  const achMap: Record<string, string> = {};
  for (const a of achievements) achMap[a.sourceKey] = a.apiName;

  const steamCompiled: CompiledExport = {
    ...compiled,
    exportBundle: {
      ...compiled.exportBundle,
      steam: { appId, achievements: achMap },
    },
  };

  // 1. 写入前端舞台到 web/
  assemblePlayerWebDir(steamCompiled, join(outDir, 'web'), options.playerDistDir, options.gameServer, options.projectDir);
  const remoteManifestFile = writeRemoteMediaManifest(steamCompiled, outDir);
  const customIconAbs = resolveCustomIconFile(options.projectDir, steamCompiled.exportBundle);

  // 2. 写入 Tauri v2 + Steamworks 工程与 SteamPipe 脚本
  writeSteamTauriProject(outDir, {
    id: compiled.exportBundle.meta.id,
    name: compiled.exportBundle.meta.name,
    version: compiled.exportBundle.meta.version,
    identifier,
    screen: compiled.exportBundle.meta.screen,
    appId,
    depotId,
    branch,
    requireSteam,
    achievements,
    customIconAbs,
  });

  const warnings = [...compiled.warnings];
  if (appId === 480) {
    warnings.push('[提示] 当前使用 Steam 测试 AppID（480 / Spacewar），正式提审上架前请替换为你在 Steamworks 申请的真实 AppID');
  }

  // 3. 可选：本机立即构建可执行文件
  const artifacts: string[] = [];
  if (options.desktop?.buildInstaller) {
    const env = detectDesktopBuildEnv();
    if (!env.ready) {
      throw new Error(`无法本机编译 Steam 客户端：${env.reason ?? '缺少 Rust / Tauri CLI'}`);
    }
    const tauriDir = join(outDir, 'src-tauri');
    execFileSync('cargo', ['tauri', 'build', '--no-bundle'], {
      cwd: tauriDir,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    const pkgName = cargoPackageName(compiled.exportBundle.meta.id);
    const exePath = join(tauriDir, 'target', 'release', process.platform === 'win32' ? `${pkgName}.exe` : pkgName);
    if (existsSync(exePath)) artifacts.push(exePath);
  }

  const totalBytes = dirSizeBytes(outDir);
  let zipPath: string | undefined;
  if (options.zip && !existsSync(join(outDir, 'src-tauri', 'target'))) {
    zipPath = `${outDir}.zip`;
    createZipFromDir(outDir, zipPath);
  }

  const remoteFiles = Object.values(compiled.exportBundle.media.entries).filter(
    (e) => e.delivery === 'remote' && e.status !== 'placeholder',
  ).length;

  return {
    target: 'desktop-steam',
    outDir,
    ...(zipPath ? { zipPath } : {}),
    ...(artifacts.length ? { artifacts } : {}),
    contentHash: steamCompiled.exportBundle.contentHash,
    title: steamCompiled.exportBundle.meta.name,
    version: steamCompiled.exportBundle.meta.version,
    mediaMode: steamCompiled.exportBundle.media.mode,
    bundledFiles: compiled.filesToBundle.length,
    remoteFiles,
    ...(remoteManifestFile ? { remoteManifestFile } : {}),
    placeholderAssets: compiled.placeholderAssets,
    missingFiles: compiled.missingFiles,
    totalBytes,
    warnings,
  };
}
