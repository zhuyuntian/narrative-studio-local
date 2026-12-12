/**
 * 桌面客户端（Windows / macOS · Tauri v2）目标适配器：
 * - 生成标准 Tauri v2 工程包（web/ + src-tauri/ + 默认图标 + Windows/macOS 构建脚本）
 * - 支持检测本机 Rust + Tauri CLI 环境，并在环境就绪且勾选时一键编译安装包
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { CompiledExport } from '../compile.ts';
import type { DesktopBuildEnv, ExportOptions, ExportReport } from '../types.ts';
import { createZipFromDir } from '../zip.ts';
import {
  assemblePlayerWebDir,
  dirSizeBytes,
  resolveCustomIconFile,
  writeRemoteMediaManifest,
} from './web-common.ts';

// ---------- 纯 Node 生成默认 32x32 PNG & ICO 图标（确保 tauri build 开箱即用） ----------

const PNG_CRC = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  PNG_CRC[i] = c >>> 0;
}

function pngCrc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = (PNG_CRC[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(pngCrc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function generateDefaultPng(size = 32): Buffer {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const row = y * stride;
    raw[row] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const idx = row + 1 + x * 4;
      const dx = x - size / 2 + 0.5;
      const dy = y - size / 2 + 0.5;
      const r = Math.hypot(dx, dy);
      const inBadge = r <= size * 0.44;
      const inRing = r >= size * 0.22 && r <= size * 0.29;
      if (!inBadge) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
      } else if (inRing) {
        raw[idx] = 251;
        raw[idx + 1] = 191;
        raw[idx + 2] = 36;
        raw[idx + 3] = 255;
      } else {
        // 叙事工坊紫色主调渐变
        const t = y / size;
        raw[idx] = Math.round(109 + t * 32);
        raw[idx + 1] = Math.round(40 + t * 30);
        raw[idx + 2] = Math.round(217 - t * 40);
        raw[idx + 3] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function wrapPngAsIco(png: Buffer, size = 32): Buffer {
  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(1, 4); // count = 1
  header[6] = size >= 256 ? 0 : size;
  header[7] = size >= 256 ? 0 : size;
  header[8] = 0; // colors
  header[9] = 0; // reserved
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bpp
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // image offset
  return Buffer.concat([header, png]);
}

export function writeTauriIcons(iconsDir: string, customIconAbs?: string | null): void {
  if (customIconAbs && existsSync(customIconAbs)) {
    const buf = readFileSync(customIconAbs);
    // 检测 PNG 魔数 89 50 4E 47，读取 IHDR 宽高后直接封装为合法 ICO
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      const w = buf.readUInt32BE(16);
      writeFileSync(join(iconsDir, 'icon.png'), buf);
      writeFileSync(join(iconsDir, 'icon.ico'), wrapPngAsIco(buf, w));
      return;
    }
  }
  const png = generateDefaultPng(32);
  writeFileSync(join(iconsDir, 'icon.png'), png);
  writeFileSync(join(iconsDir, 'icon.ico'), wrapPngAsIco(png, 32));
}

export function normalizeSemver(version: string): string {
  const cleaned = version.trim().replace(/^v/i, '');
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(cleaned);
  if (!m) return '0.1.0';
  return `${m[1]}.${m[2] ?? '0'}.${m[3] ?? '0'}`;
}

export function normalizeIdentifier(raw: string | undefined, projectId: string): string {
  const base = raw?.trim() || `com.narrativestudio.${projectId}`;
  const cleaned = base
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\.+|\.+$/g, '');
  return cleaned.includes('.') ? cleaned : `com.narrativestudio.${cleaned || 'game'}`;
}

export function cargoPackageName(projectId: string): string {
  const slug = projectId.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return `studio_${slug || 'game'}`;
}

/** 按工程画面比例计算桌面端初始窗口尺寸（9:16 竖屏约 473×840，16:9 横屏 1280×720） */
export function computeDesktopWindowSize(screen: { width: number; height: number }): {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
} {
  const ratio = screen.width / Math.max(1, screen.height);
  let width: number;
  let height: number;
  if (screen.height > screen.width) {
    height = 840;
    width = Math.max(360, Math.round(height * ratio));
  } else {
    width = Math.min(1280, Math.max(960, screen.width));
    height = Math.max(540, Math.round(width / ratio));
  }
  return {
    width,
    height,
    minWidth: Math.max(320, Math.round(width * 0.5)),
    minHeight: Math.max(320, Math.round(height * 0.5)),
  };
}

// ---------- 环境检测与可选一键构建 ----------

function tryCommand(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 5000,
      shell: process.platform === 'win32',
    }).trim();
  } catch {
    return null;
  }
}

export function detectDesktopBuildEnv(): DesktopBuildEnv {
  const rustVersion = tryCommand('rustc', ['--version']);
  if (!rustVersion) {
    return {
      ready: false,
      reason: '本机未检测到 Rust 工具链（rustc）。仍可导出标准 Tauri 工程包，拷贝到装有 Rust 的构建机运行 build-windows.ps1 即可打包。',
    };
  }
  const cargoTauri = tryCommand('cargo', ['tauri', '--version']);
  if (cargoTauri) {
    return { ready: true, rustVersion, tauriCli: cargoTauri };
  }
  return {
    ready: false,
    rustVersion,
    reason: '已检测到 Rust，但未安装 Tauri CLI（可运行 cargo install tauri-cli@^2 后开启一键构建）。',
  };
}

function collectBundleArtifacts(tauriDir: string): string[] {
  const bundleRoot = join(tauriDir, 'target', 'release', 'bundle');
  if (!existsSync(bundleRoot)) return [];
  const out: string[] = [];
  const exts = new Set(['.exe', '.msi', '.dmg', '.appimage', '.deb']);
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.endsWith('.app')) out.push(abs);
        else walk(abs);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        for (const ext of exts) {
          if (lower.endsWith(ext)) {
            out.push(abs);
            break;
          }
        }
      }
    }
  };
  walk(bundleRoot);
  return out;
}

// ---------- Tauri v2 工程模板写入 ----------

function writeTauriProject(
  outDir: string,
  meta: {
    id: string;
    name: string;
    version: string;
    identifier: string;
    screen: { width: number; height: number };
    customIconAbs?: string | null;
  },
): void {
  const tauriDir = join(outDir, 'src-tauri');
  const srcDir = join(tauriDir, 'src');
  const capDir = join(tauriDir, 'capabilities');
  const iconsDir = join(tauriDir, 'icons');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(capDir, { recursive: true });
  mkdirSync(iconsDir, { recursive: true });

  const pkgName = cargoPackageName(meta.id);
  const semver = normalizeSemver(meta.version);
  const win = computeDesktopWindowSize(meta.screen);

  // 1. Cargo.toml
  writeFileSync(
    join(tauriDir, 'Cargo.toml'),
    [
      '[package]',
      `name = "${pkgName}"`,
      `version = "${semver}"`,
      `description = "${meta.name.replace(/"/g, '\\"')}"`,
      'edition = "2021"',
      '',
      '[lib]',
      `name = "${pkgName}_lib"`,
      'crate-type = ["staticlib", "cdylib", "rlib"]',
      '',
      '[build-dependencies]',
      'tauri-build = { version = "2", features = [] }',
      '',
      '[dependencies]',
      'tauri = { version = "2", features = [] }',
      'serde = { version = "1", features = ["derive"] }',
      'serde_json = "1"',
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
    build: {
      frontendDist: '../web',
    },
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
      security: {
        csp: null,
      },
    },
    bundle: {
      active: true,
      targets: 'all',
      icon: ['icons/icon.ico', 'icons/icon.png'],
    },
  };
  writeFileSync(join(tauriDir, 'tauri.conf.json'), JSON.stringify(tauriConf, null, 2) + '\n', 'utf8');

  // 4. capabilities/default.json
  const cap = {
    $schema: '../gen/schemas/desktop-schema.json',
    identifier: 'default',
    description: 'Narrative Studio 桌面播放器默认权限',
    windows: ['main'],
    permissions: ['core:default', 'core:window:allow-set-fullscreen', 'core:window:allow-is-fullscreen'],
  };
  writeFileSync(join(capDir, 'default.json'), JSON.stringify(cap, null, 2) + '\n', 'utf8');

  // 5. src/main.rs
  writeFileSync(
    join(srcDir, 'main.rs'),
    [
      '#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]',
      '',
      'fn main() {',
      `    ${pkgName}_lib::run();`,
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 6. src/lib.rs（系统用户目录原子存档 + 全屏切换 + 退出；预留 Steamworks 接入点）
  writeFileSync(
    join(srcDir, 'lib.rs'),
    [
      'use std::fs;',
      'use std::path::PathBuf;',
      'use tauri::Manager;',
      '',
      'fn safe_key_file(app: &tauri::AppHandle, key: &str) -> Result<PathBuf, String> {',
      '    let dir = app',
      '        .path()',
      '        .app_data_dir()',
      '        .map_err(|e| e.to_string())?',
      '        .join("saves");',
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
      '    if !path.exists() {',
      '        return Ok(None);',
      '    }',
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
      '    if path.exists() {',
      '        fs::remove_file(path).map_err(|e| e.to_string())?;',
      '    }',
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
      '#[cfg_attr(mobile, tauri::mobile_entry_point)]',
      'pub fn run() {',
      '    // 如需上架 Steam，可在此初始化 steamworks::Client::init() 并挂载成就/云存档命令',
      '    tauri::Builder::default()',
      '        .invoke_handler(tauri::generate_handler![',
      '            studio_store_get,',
      '            studio_store_set,',
      '            studio_store_remove,',
      '            studio_toggle_fullscreen,',
      '            studio_quit,',
      '        ])',
      '        .run(tauri::generate_context!())',
      '        .expect("error while running narrative studio desktop app");',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 7. 应用图标（优先使用用户指定的 PNG 素材，否则生成默认紫色图标）
  writeTauriIcons(iconsDir, meta.customIconAbs);

  // 8. Windows / macOS 一键构建脚本 + 打包说明
  writeFileSync(
    join(outDir, 'build-windows.ps1'),
    [
      '# 在装有 Rust + Tauri CLI (cargo install tauri-cli@^2) 的 Windows 机器上构建桌面安装包',
      '$ErrorActionPreference = "Stop"',
      'Set-Location (Join-Path $PSScriptRoot "src-tauri")',
      'cargo tauri build',
      'Write-Host "构建完成！安装包位于 src-tauri/target/release/bundle/" -ForegroundColor Green',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, 'build-macos.sh'),
    [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'cd "$(dirname "$0")/src-tauri"',
      'cargo tauri build',
      'echo "构建完成！安装包位于 src-tauri/target/release/bundle/"',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, '桌面打包说明.md'),
    [
      `# ${meta.name} · 桌面客户端（Tauri v2）打包说明`,
      '',
      `- 应用标识：\`${meta.identifier}\``,
      `- 版本号：\`${semver}\``,
      `- 初始窗口：\`${win.width} × ${win.height}\`（按工程画面比例 ${meta.screen.width}×${meta.screen.height} 计算）`,
      '',
      '## 1. 环境准备（只需做一次）',
      '',
      '1. 安装 Rust 工具链（https://rustup.rs/）；Windows 需同时安装 Visual Studio C++ 生成工具（含 WebView2）。',
      '2. 安装 Tauri v2 CLI：',
      '   ```bash',
      '   cargo install tauri-cli@^2',
      '   ```',
      '',
      '## 2. 一键构建安装包',
      '',
      '- **Windows**：右键运行 `build-windows.ps1`，或在终端执行 `cd src-tauri && cargo tauri build`。产物为 `.exe`（NSIS）与 `.msi`。',
      '- **macOS**：执行 `bash build-macos.sh`。产物为 `.app` 与 `.dmg`。',
      '- **替换图标**：直接替换 `src-tauri/icons/icon.ico` 与 `icon.png` 后重新构建即可。',
      '',
      '## 3. 玩家存档位置（支持 Steam Auto-Cloud）',
      '',
      `- Windows：\`%APPDATA%\\${meta.identifier}\\saves\\\``,
      `- macOS：\`~/Library/Application Support/${meta.identifier}/saves/\``,
      '',
    ].join('\n'),
    'utf8',
  );
}

export function exportDesktopTauri(compiled: CompiledExport, options: ExportOptions): ExportReport {
  const { outDir } = options;
  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const identifier = normalizeIdentifier(options.desktop?.identifier, compiled.exportBundle.meta.id);

  // 1. 写入前端静态资源到 web/
  assemblePlayerWebDir(compiled, join(outDir, 'web'), options.playerDistDir, options.gameServer, options.projectDir);
  const remoteManifestFile = writeRemoteMediaManifest(compiled, outDir);
  const customIconAbs = resolveCustomIconFile(options.projectDir, compiled.exportBundle);

  // 2. 写入标准 Tauri v2 工程骨架到 src-tauri/
  writeTauriProject(outDir, {
    id: compiled.exportBundle.meta.id,
    name: compiled.exportBundle.meta.name,
    version: compiled.exportBundle.meta.version,
    identifier,
    screen: compiled.exportBundle.meta.screen,
    customIconAbs,
  });

  // 3. 可选：在环境就绪时立即本机编译安装包
  const artifacts: string[] = [];
  const warnings = [...compiled.warnings];
  if (options.desktop?.buildInstaller) {
    const env = detectDesktopBuildEnv();
    if (!env.ready) {
      throw new Error(`无法本机编译桌面安装包：${env.reason ?? '缺少 Rust / Tauri CLI'}`);
    }
    const tauriDir = join(outDir, 'src-tauri');
    execFileSync('cargo', ['tauri', 'build'], {
      cwd: tauriDir,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    artifacts.push(...collectBundleArtifacts(tauriDir));
    if (artifacts.length === 0) {
      warnings.push('[提示] cargo tauri build 已执行完成，但未在 bundle 目录发现安装包，请检查 src-tauri/target/release');
    }
  }

  // 4. 打包工程目录为 .zip（不含庞大的 target/ 编译缓存，避免 zip 体积暴涨）
  const totalBytes = dirSizeBytes(outDir);
  let zipPath: string | undefined;
  if (options.zip) {
    const targetDir = join(outDir, 'src-tauri', 'target');
    const hadTarget = existsSync(targetDir);
    if (!hadTarget) {
      zipPath = `${outDir}.zip`;
      createZipFromDir(outDir, zipPath);
    } else {
      warnings.push('[提示] 已执行本机编译，安装包位于上方构建产物路径；如需单独分发源码工程请勿勾选立即编译');
    }
  }

  const remoteFiles = Object.values(compiled.exportBundle.media.entries).filter(
    (e) => e.delivery === 'remote' && e.status !== 'placeholder',
  ).length;

  return {
    target: 'desktop-tauri',
    outDir,
    ...(zipPath ? { zipPath } : {}),
    ...(artifacts.length ? { artifacts } : {}),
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
