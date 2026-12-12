import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compileExport,
  computeDesktopWindowSize,
  exportProject,
  inspectExportReadiness,
  normalizeIdentifier,
  normalizeSemver,
} from '@studio/exporter';
import { createFromTemplate, readProjectDir, writeProject } from '@studio/project';
import {
  compileExportBundle,
  MemoryStore,
  resolveMedia,
  RuntimeSession,
  sha256Hex,
  type ExportBundle,
  type PlatformAdapter,
} from '@studio/runtime';
import { Workspace } from '@studio/server';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeAdapter(store = new MemoryStore()): PlatformAdapter {
  let tick = 1;
  return {
    name: 'test',
    store,
    now: () => `2026-12-06T00:00:0${tick++}.000Z`,
    newSeed: () => 42,
  };
}

function makeMockPlayerDist(): string {
  const dir = makeTempDir('studio-player-dist-');
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>Player</title></head><body></body></html>', 'utf8');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'index.js'), 'console.log("ok");', 'utf8');
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('runtime: 会话、自动存档与旧存档兼容', () => {
  it('每步自动存档，重新打开恢复相同状态与设置', async () => {
    const projDir = makeTempDir('studio-proj-');
    writeProject(projDir, createFromTemplate('drama', { id: 'test_story', name: '测试互动剧' }));

    const compiled = compileExport({
      projectDir: projDir,
      target: 'web-static',
      mediaMode: 'bundled',
    });

    const store = new MemoryStore();
    const s1 = await RuntimeSession.open(compiled.exportBundle, makeAdapter(store));
    await s1.updateSettings({ timerMode: 'relaxed', sound: false });

    // 推进几步直到遇到选择或结束
    for (let i = 0; i < 6; i++) {
      const snap = s1.getSnapshot();
      if ('finished' in snap.pending || !('options' in snap.pending)) break;
      const firstOpt = snap.pending.options[0];
      if (!firstOpt) break;
      await s1.act(firstOpt.action);
    }

    const before = s1.getSnapshot();
    const s2 = await RuntimeSession.open(compiled.exportBundle, makeAdapter(store));
    const after = s2.getSnapshot();

    expect(after.state.actionCount).toBe(before.state.actionCount);
    expect(after.history.length).toBeGreaterThan(0);
    expect(Array.isArray(after.nextAssetIds)).toBe(true);
    expect(after.profile.settings.timerMode).toBe('relaxed');
    expect(after.profile.settings.sound).toBe(false);
    expect(after.notice).toBeNull();
  });

  it('内容更新后（contentHash 变化）：动作仍有效时无缝重放，失效时保留跨周目记录并提示', async () => {
    const projDir = makeTempDir('studio-compat-');
    writeProject(projDir, createFromTemplate('drama', { id: 'compat_test', name: '兼容测试' }));
    const compiled = compileExport({
      projectDir: projDir,
      target: 'web-static',
      mediaMode: 'bundled',
    });

    const store = new MemoryStore();
    const s1 = await RuntimeSession.open(compiled.exportBundle, makeAdapter(store));
    const snap1 = s1.getSnapshot();
    if ('options' in snap1.pending && snap1.pending.options[0]) {
      await s1.act(snap1.pending.options[0].action);
    }

    // 模拟发布新版本（哈希改变但结构兼容）
    const v2: ExportBundle = { ...compiled.exportBundle, contentHash: 'new-hash-compatible-v2' };
    const s2 = await RuntimeSession.open(v2, makeAdapter(store));
    expect(s2.getSnapshot().notice?.kind).toBe('updated-replayed');
    expect(s2.getSnapshot().state.actionCount).toBe(s1.getSnapshot().state.actionCount);

    // 模拟把旧存档里的 actions 改坏，触发重置兜底（保留跨周目设置）
    await s2.updateSettings({ timerMode: 'off' });
    const saveKey = `studio:${v2.meta.id}:save`;
    const rawSave = JSON.parse(store.get(saveKey) ?? '{}') as Record<string, unknown>;
    store.set(
      saveKey,
      JSON.stringify({
        ...rawSave,
        contentHash: 'older-hash',
        actions: [{ t: 'choose', index: 999 }],
        lastChapter: undefined,
      }),
    );

    const s3 = await RuntimeSession.open(v2, makeAdapter(store));
    expect(s3.getSnapshot().notice?.kind).toBe('updated-reset');
    expect(s3.getSnapshot().profile.settings.timerMode).toBe('off');
  });

  it('resolveMedia 正确区分 bundled / remote / placeholder', () => {
    const projDir = makeTempDir('studio-media-res-');
    writeProject(projDir, createFromTemplate('drama', { id: 'media_res', name: '素材解析' }));
    const compiled = compileExport({
      projectDir: projDir,
      target: 'web-static',
      mediaMode: 'bundled',
    });
    const bundle: ExportBundle = {
      ...compiled.exportBundle,
      media: {
        mode: 'hybrid',
        remoteBase: 'https://cdn.example.com/media',
        entries: {
          bg1: { file: 'bg/room.jpg', kind: 'bg', delivery: 'bundled' },
          vid1: { file: 'video/intro.mp4', kind: 'video', delivery: 'remote' },
          ph1: { file: 'bg/todo.jpg', kind: 'bg', status: 'placeholder', note: '待画', delivery: 'bundled' },
        },
      },
    };
    expect(resolveMedia(bundle, 'bg1').url).toBe('./media/bg/room.jpg');
    expect(resolveMedia(bundle, 'vid1').url).toBe('https://cdn.example.com/media/video/intro.mp4');
    expect(resolveMedia(bundle, 'vid1', { remoteBase: 'https://override.test/m' }).url).toBe(
      'https://override.test/m/video/intro.mp4',
    );
    expect(resolveMedia(bundle, 'ph1')).toEqual({ url: null, placeholder: true, note: '待画' });
  });
});

describe('exporter: Web 静态包、自托管包、素材模式与 ZIP 打包', () => {
  it('导出 web-static 与 web-server 包并生成标准 ZIP', () => {
    const projDir = makeTempDir('studio-exp-proj-');
    writeProject(projDir, createFromTemplate('drama', { id: 'export_test', name: '导出测试剧' }));
    // 保留模板原有的 bg_dock，并补充实体文件与一个视频素材
    mkdirSync(join(projDir, 'media'), { recursive: true });
    writeFileSync(join(projDir, 'media', 'bg_dock.jpg'), Buffer.from('fake-jpg-bytes'));
    writeFileSync(join(projDir, 'media', 'vid_01.mp4'), Buffer.from('fake-mp4-bytes'));
    writeFileSync(
      join(projDir, 'assets.yaml'),
      [
        '- id: bg_dock',
        '  type: bg',
        '  file: media/bg_dock.jpg',
        '  status: final',
        '- id: vid_01',
        '  type: video',
        '  file: media/vid_01.mp4',
        '  status: final',
        '',
      ].join('\n'),
      'utf8',
    );

    const playerDist = makeMockPlayerDist();

    // 1. web-static + bundled + zip
    const staticOut = join(makeTempDir('studio-out-'), 'static');
    const rStatic = exportProject({
      projectDir: projDir,
      target: 'web-static',
      outDir: staticOut,
      mediaMode: 'bundled',
      title: '自定义剧名',
      version: '1.2.0',
      zip: true,
      playerDistDir: playerDist,
    });

    expect(rStatic.bundledFiles).toBe(2);
    expect(rStatic.remoteFiles).toBe(0);
    expect(existsSync(join(staticOut, 'index.html'))).toBe(true);
    expect(readFileSync(join(staticOut, 'index.html'), 'utf8')).toContain('<title>自定义剧名</title>');
    expect(existsSync(join(staticOut, 'bundle.json'))).toBe(true);
    expect(existsSync(join(staticOut, 'config.js'))).toBe(true);
    expect(existsSync(join(staticOut, 'media', 'bg_dock.jpg'))).toBe(true);
    expect(existsSync(join(staticOut, 'media', 'vid_01.mp4'))).toBe(true);
    expect(existsSync(join(staticOut, '发布说明.md'))).toBe(true);
    expect(rStatic.zipPath && existsSync(rStatic.zipPath)).toBe(true);
    // 验证 ZIP 魔数 PK\x03\x04
    const zipBytes = readFileSync(rStatic.zipPath!);
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);

    // 2. web-server + hybrid（图片随包，视频走远端）
    const serverOut = join(makeTempDir('studio-out-'), 'server');
    const rServer = exportProject({
      projectDir: projDir,
      target: 'web-server',
      outDir: serverOut,
      mediaMode: 'hybrid',
      remoteBase: 'https://media.example.com/media',
      playerDistDir: playerDist,
    });

    expect(rServer.bundledFiles).toBe(1);
    expect(rServer.remoteFiles).toBe(1);
    expect(rServer.remoteManifestFile).toBe('remote-media-manifest.json');
    expect(existsSync(join(serverOut, 'remote-media-manifest.json'))).toBe(true);
    const remoteManifest = JSON.parse(readFileSync(join(serverOut, 'remote-media-manifest.json'), 'utf8')) as {
      totalRemoteFiles: number;
      files: { assetId: string; relPath: string }[];
    };
    expect(remoteManifest.totalRemoteFiles).toBe(1);
    expect(remoteManifest.files[0]?.assetId).toBe('vid_01');
    expect(existsSync(join(serverOut, 'media', 'bg_dock.jpg'))).toBe(true);
    expect(existsSync(join(serverOut, 'media', 'vid_01.mp4'))).toBe(false);
    expect(readFileSync(join(serverOut, 'config.js'), 'utf8')).toContain('https://media.example.com/media');
    expect(existsSync(join(serverOut, 'Dockerfile'))).toBe(true);
    expect(existsSync(join(serverOut, 'nginx.conf.example'))).toBe(true);
    expect(existsSync(join(serverOut, 'docker-compose.yml'))).toBe(true);
  });

  it('严格发布模式会阻断包含占位素材的导出，体检接口返回准确统计', () => {
    const projDir = makeTempDir('studio-strict-');
    writeProject(projDir, createFromTemplate('drama', { id: 'strict_test', name: '占位测试' }));
    writeFileSync(
      join(projDir, 'assets.yaml'),
      ['- id: bg_dock', '  type: bg', '  file: media/bg_dock.jpg', '  status: placeholder', ''].join('\n'),
      'utf8',
    );

    const readiness = inspectExportReadiness(projDir);
    expect(readiness.errors).toBe(0);
    expect(readiness.placeholderAssets).toBe(1);

    expect(() =>
      exportProject({
        projectDir: projDir,
        target: 'web-static',
        outDir: join(makeTempDir('studio-out-'), 'strict'),
        forbidPlaceholders: true,
        playerDistDir: makeMockPlayerDist(),
      }),
    ).toThrow(/占位素材/);
  });

  it('纯 TS sha256Hex 与 Node crypto SHA-256 完全一致，且前端预编译 bundle 可直传 Workspace 打包', () => {
    const samples = ['', 'hello', '青梧公寓 · narrative_studio', JSON.stringify({ a: 1, b: [2, 3, '中文'] })];
    for (const s of samples) {
      expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
    }

    const wsRoot = makeTempDir('studio-ws-precompiled-');
    const ws = new Workspace(wsRoot);
    const dir = ws.create({ template: 'drama', name: '预编译直传测试' });
    const projPath = join(wsRoot, dir);
    const raw = readProjectDir(projPath, []);
    expect(raw).not.toBeNull();

    const compiled = compileExportBundle(raw!, {
      target: 'web-static',
      mediaMode: 'bundled',
      builtAt: '2026-12-06T13:45:00.000Z',
      mediaFiles: [],
      title: '预编译标题',
      version: '2.0.0',
    });

    const res = ws.runExport(dir, {
      target: 'web-static',
      mediaMode: 'bundled',
      bundle: compiled.exportBundle,
    });
    expect(res.contentHash).toBe(compiled.exportBundle.contentHash);
    expect(res.title).toBe('预编译标题');
    expect(res.version).toBe('2.0.0');
  });

  it('Workspace 导出接口与历史列表端到端可用', () => {
    const wsRoot = makeTempDir('studio-ws-');
    const ws = new Workspace(wsRoot);
    const dir = ws.create({ template: 'drama', name: '工作区导出测试' });

    const before = ws.exportState(dir);
    expect(before.readiness.errors).toBe(0);
    expect(before.history).toHaveLength(0);

    const res = ws.runExport(dir, { target: 'web-static', mediaMode: 'bundled' });
    expect(res.zipName?.endsWith('.zip')).toBe(true);
    expect(res.contentHash.length).toBe(64);

    const zip = ws.openExportZip(dir, res.zipName!);
    expect(zip.size).toBeGreaterThan(100);

    const after = ws.exportState(dir);
    expect(after.history).toHaveLength(1);
    expect(after.history[0]?.name).toBe(res.zipName);
  });

  it('desktop-tauri: 生成完整 Tauri v2 工程包（按比例窗口、有效 PNG/ICO、Rust 存档与构建脚本）', () => {
    expect(normalizeSemver('1')).toBe('1.0.0');
    expect(normalizeSemver('v2.3')).toBe('2.3.0');
    expect(normalizeSemver('1.2.3-beta')).toBe('1.2.3');
    expect(normalizeIdentifier(undefined, 'qingwu')).toBe('com.narrativestudio.qingwu');
    expect(normalizeIdentifier('Com.MyStudio.Game_1', 'x')).toBe('com.mystudio.game1');

    const portrait = computeDesktopWindowSize({ width: 720, height: 1280 });
    expect(portrait.height).toBe(840);
    expect(portrait.width).toBe(473);
    const landscape = computeDesktopWindowSize({ width: 1280, height: 720 });
    expect(landscape.width).toBe(1280);
    expect(landscape.height).toBe(720);

    const projDir = makeTempDir('studio-desktop-proj-');
    writeProject(projDir, createFromTemplate('drama', { id: 'qingwu_pc', name: '青梧桌面版', screen: { width: 720, height: 1280 } }));
    mkdirSync(join(projDir, 'media'), { recursive: true });
    writeFileSync(join(projDir, 'media', 'bg_dock.jpg'), Buffer.from('fake-jpg-bytes'));
    writeFileSync(
      join(projDir, 'assets.yaml'),
      ['- id: bg_dock', '  type: bg', '  file: media/bg_dock.jpg', '  status: final', ''].join('\n'),
      'utf8',
    );

    const outDir = join(makeTempDir('studio-desktop-out-'), 'qingwu-desktop');
    const report = exportProject({
      projectDir: projDir,
      target: 'desktop-tauri',
      outDir,
      mediaMode: 'bundled',
      version: '1',
      desktop: { identifier: 'com.demo.qingwu' },
      zip: true,
      playerDistDir: makeMockPlayerDist(),
    });

    expect(report.target).toBe('desktop-tauri');
    expect(report.bundledFiles).toBe(1);
    expect(report.zipPath && existsSync(report.zipPath)).toBe(true);

    // 验证前端舞台在 web/ 下
    expect(existsSync(join(outDir, 'web', 'index.html'))).toBe(true);
    expect(existsSync(join(outDir, 'web', 'bundle.json'))).toBe(true);
    expect(existsSync(join(outDir, 'web', 'media', 'bg_dock.jpg'))).toBe(true);

    // 验证 Tauri v2 工程结构
    const conf = JSON.parse(readFileSync(join(outDir, 'src-tauri', 'tauri.conf.json'), 'utf8')) as {
      productName: string;
      version: string;
      identifier: string;
      build: { frontendDist: string };
      app: { windows: { width: number; height: number }[] };
    };
    expect(conf.productName).toBe('青梧桌面版');
    expect(conf.version).toBe('1.0.0');
    expect(conf.identifier).toBe('com.demo.qingwu');
    expect(conf.build.frontendDist).toBe('../web');
    expect(conf.app.windows[0]?.width).toBe(473);
    expect(conf.app.windows[0]?.height).toBe(840);

    expect(readFileSync(join(outDir, 'src-tauri', 'Cargo.toml'), 'utf8')).toContain('tauri = { version = "2"');
    expect(readFileSync(join(outDir, 'src-tauri', 'src', 'lib.rs'), 'utf8')).toContain('studio_store_set');
    expect(existsSync(join(outDir, 'src-tauri', 'capabilities', 'default.json'))).toBe(true);
    expect(existsSync(join(outDir, 'build-windows.ps1'))).toBe(true);
    expect(existsSync(join(outDir, 'build-macos.sh'))).toBe(true);
    expect(existsSync(join(outDir, '桌面打包说明.md'))).toBe(true);

    // 验证自动生成的 PNG (89 50 4E 47) 与 ICO (00 00 01 00) 魔数
    const png = readFileSync(join(outDir, 'src-tauri', 'icons', 'icon.png'));
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    const ico = readFileSync(join(outDir, 'src-tauri', 'icons', 'icon.ico'));
    expect(ico[0]).toBe(0x00);
    expect(ico[2]).toBe(0x01);

    // Workspace 端到端桌面导出
    const wsRoot = makeTempDir('studio-ws-desktop-');
    const ws = new Workspace(wsRoot);
    const dir = ws.create({ template: 'drama', name: '桌面工作区测试' });
    const wsRes = ws.runExport(dir, {
      target: 'desktop-tauri',
      mediaMode: 'bundled',
      desktop: { identifier: 'com.demo.wsdesktop' },
    });
    expect(wsRes.zipName?.endsWith('.zip')).toBe(true);
    expect(ws.openExportZip(dir, wsRes.zipName!).size).toBeGreaterThan(100);
  });

  it('wechat-game / douyin-game: 生成原生小游戏工程包（横竖屏、AppID、HTTPS 校验与 4MB 预警）', () => {
    const mockRuntime = join(makeTempDir('studio-mg-rt-'), 'runtime.js');
    writeFileSync(mockRuntime, 'module.exports = { bootMiniGame: async () => {} };\n', 'utf8');

    // 1. 微信小游戏（竖屏 9:16 + HTTPS 远端素材）
    const projPortrait = makeTempDir('studio-wx-proj-');
    writeProject(
      projPortrait,
      createFromTemplate('drama', { id: 'wx_game', name: '微信互动剧', screen: { width: 720, height: 1280 } }),
    );
    mkdirSync(join(projPortrait, 'media'), { recursive: true });
    writeFileSync(join(projPortrait, 'media', 'bg_dock.jpg'), Buffer.from('fake-jpg'));
    writeFileSync(
      join(projPortrait, 'assets.yaml'),
      ['- id: bg_dock', '  type: bg', '  file: media/bg_dock.jpg', '  status: final', ''].join('\n'),
      'utf8',
    );

    const wxOut = join(makeTempDir('studio-wx-out-'), 'wx');
    const wxReport = exportProject({
      projectDir: projPortrait,
      target: 'wechat-game',
      outDir: wxOut,
      mediaMode: 'remote',
      remoteBase: 'https://cdn.example.com/media',
      minigame: { appId: 'wx1234567890abcdef' },
      zip: true,
      minigameRuntimePath: mockRuntime,
    });

    expect(wxReport.target).toBe('wechat-game');
    expect(wxReport.bundledFiles).toBe(0);
    expect(wxReport.remoteFiles).toBe(1);
    expect(wxReport.warnings.some((w) => w.includes('HTTPS'))).toBe(false);
    expect(existsSync(join(wxOut, 'game.js'))).toBe(true);
    expect(existsSync(join(wxOut, 'runtime.js'))).toBe(true);
    expect(existsSync(join(wxOut, 'bundle.js'))).toBe(true);
    expect(existsSync(join(wxOut, '小游戏导入说明.md'))).toBe(true);
    expect(wxReport.zipPath && existsSync(wxReport.zipPath)).toBe(true);

    const wxGameJson = JSON.parse(readFileSync(join(wxOut, 'game.json'), 'utf8')) as { deviceOrientation: string };
    expect(wxGameJson.deviceOrientation).toBe('portrait');
    const wxCfg = JSON.parse(readFileSync(join(wxOut, 'project.config.json'), 'utf8')) as { appid: string; compileType: string };
    expect(wxCfg.appid).toBe('wx1234567890abcdef');
    expect(wxCfg.compileType).toBe('game');
    expect(readFileSync(join(wxOut, 'config.js'), 'utf8')).toContain('https://cdn.example.com/media');

    // 2. 抖音小游戏（横屏 16:9 + HTTP 地址触发 HTTPS 警告 + 默认测试号）
    const projLandscape = makeTempDir('studio-dy-proj-');
    writeProject(
      projLandscape,
      createFromTemplate('drama', { id: 'dy_game', name: '抖音互动剧', screen: { width: 1280, height: 720 } }),
    );
    writeFileSync(
      join(projLandscape, 'assets.yaml'),
      ['- id: bg_dock', '  type: bg', '  file: media/bg_dock.jpg', '  status: final', ''].join('\n'),
      'utf8',
    );
    const dyOut = join(makeTempDir('studio-dy-out-'), 'dy');
    const dyReport = exportProject({
      projectDir: projLandscape,
      target: 'douyin-game',
      outDir: dyOut,
      mediaMode: 'remote',
      remoteBase: 'http://insecure.example.com/media',
      minigameRuntimePath: mockRuntime,
    });
    const dyGameJson = JSON.parse(readFileSync(join(dyOut, 'game.json'), 'utf8')) as { deviceOrientation: string };
    expect(dyGameJson.deviceOrientation).toBe('landscape');
    const dyCfg = JSON.parse(readFileSync(join(dyOut, 'project.config.json'), 'utf8')) as { appid: string };
    expect(dyCfg.appid).toBe('testAppId');
    expect(dyReport.warnings.some((w) => w.includes('HTTPS'))).toBe(true);

    // 3. Workspace 端到端微信小游戏导出（使用真实构建出的 runtime.js）
    const wsRoot = makeTempDir('studio-ws-mg-');
    const ws = new Workspace(wsRoot);
    const dir = ws.create({ template: 'drama', name: '小游戏工作区测试' });
    const wsRes = ws.runExport(dir, {
      target: 'wechat-game',
      mediaMode: 'remote',
      remoteBase: 'https://media.example.com/media',
      minigame: { appId: 'wxtest001' },
    });
    expect(wsRes.zipName?.endsWith('.zip')).toBe(true);
    expect(ws.openExportZip(dir, wsRes.zipName!).size).toBeGreaterThan(100);
  });

  it('desktop-steam: 生成 Steamworks 工程包（VDF 上传脚本、成就映射 CSV、DRM 配置与 bundle.steam）', () => {
    const projDir = makeTempDir('studio-steam-proj-');
    writeProject(
      projDir,
      createFromTemplate('drama', { id: 'qingwu_steam', name: '青梧 Steam 版', screen: { width: 1280, height: 720 } }),
    );
    mkdirSync(join(projDir, 'media'), { recursive: true });
    writeFileSync(join(projDir, 'media', 'bg_dock.jpg'), Buffer.from('fake-jpg'));
    writeFileSync(
      join(projDir, 'assets.yaml'),
      ['- id: bg_dock', '  type: bg', '  file: media/bg_dock.jpg', '  status: final', ''].join('\n'),
      'utf8',
    );

    const outDir = join(makeTempDir('studio-steam-out-'), 'steam-pkg');
    const report = exportProject({
      projectDir: projDir,
      target: 'desktop-steam',
      outDir,
      mediaMode: 'bundled',
      version: '1.0.0',
      desktop: { identifier: 'com.demo.qingwusteam' },
      steam: { appId: 1234560, depotId: 1234561, branch: 'staging', requireSteam: true },
      zip: true,
      playerDistDir: makeMockPlayerDist(),
    });

    expect(report.target).toBe('desktop-steam');
    expect(report.bundledFiles).toBe(1);
    expect(report.zipPath && existsSync(report.zipPath)).toBe(true);
    expect(report.warnings.some((w) => w.includes('480'))).toBe(false);

    // 验证 web/bundle.json 注入了 steam.appId 与结局/章节成就映射
    const bundleJson = JSON.parse(readFileSync(join(outDir, 'web', 'bundle.json'), 'utf8')) as ExportBundle;
    expect(bundleJson.steam?.appId).toBe(1234560);
    expect(Object.keys(bundleJson.steam?.achievements ?? {}).length).toBeGreaterThan(0);

    // 验证 Steamworks Rust 源码、Cargo feature 与 steam_appid.txt
    expect(readFileSync(join(outDir, 'steam_appid.txt'), 'utf8').trim()).toBe('1234560');
    expect(readFileSync(join(outDir, 'src-tauri', 'Cargo.toml'), 'utf8')).toContain('steam-sdk = ["dep:steamworks"]');
    const libRs = readFileSync(join(outDir, 'src-tauri', 'src', 'lib.rs'), 'utf8');
    expect(libRs).toContain('const STEAM_APP_ID: u32 = 1234560;');
    expect(libRs).toContain('const REQUIRE_STEAM: bool = true;');
    expect(libRs).toContain('studio_steam_unlock_achievement');

    // 验证 SteamPipe VDF、成就 CSV 与脚本
    const appVdf = readFileSync(join(outDir, 'steam', 'app_build_1234560.vdf'), 'utf8');
    expect(appVdf).toContain('"AppID" "1234560"');
    expect(appVdf).toContain('"SetLive" "staging"');
    expect(appVdf).toContain('"1234561" "depot_build_1234561.vdf"');
    expect(existsSync(join(outDir, 'steam', 'depot_build_1234561.vdf'))).toBe(true);
    expect(existsSync(join(outDir, 'steam', 'upload-steam.ps1'))).toBe(true);
    expect(existsSync(join(outDir, 'build-steam.ps1'))).toBe(true);
    expect(existsSync(join(outDir, 'Steam上架与发布说明.md'))).toBe(true);
    const csv = readFileSync(join(outDir, 'steam', 'achievements.csv'), 'utf8');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('ACH_');

    // Workspace 端到端 Steam 导出
    const wsRoot = makeTempDir('studio-ws-steam-');
    const ws = new Workspace(wsRoot);
    const dir = ws.create({ template: 'drama', name: 'Steam工作区测试' });
    const wsRes = ws.runExport(dir, {
      target: 'desktop-steam',
      mediaMode: 'bundled',
      steam: { appId: 480, branch: 'beta' },
    });
    expect(wsRes.zipName?.endsWith('.zip')).toBe(true);
    expect(ws.openExportZip(dir, wsRes.zipName!).size).toBeGreaterThan(100);
  });

  it('自定义封面图与 PNG 应用图标：写入 Web favicon、bundle.meta.coverAsset 与桌面端 icon.png/ico', () => {
    const projDir = makeTempDir('studio-icon-proj-');
    writeProject(projDir, createFromTemplate('drama', { id: 'custom_brand', name: '品牌定制剧' }));
    mkdirSync(join(projDir, 'media'), { recursive: true });
    // 构造一个最小合法 PNG 头（含 89 50 4E 47 与 IHDR 宽高 64×64）
    const fakePng = Buffer.alloc(32);
    fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    fakePng.writeUInt32BE(13, 8);
    fakePng.write('IHDR', 12, 'ascii');
    fakePng.writeUInt32BE(64, 16);
    fakePng.writeUInt32BE(64, 20);
    writeFileSync(join(projDir, 'media', 'bg_dock.jpg'), Buffer.from('cover-jpg'));
    writeFileSync(join(projDir, 'media', 'app_icon.png'), fakePng);
    writeFileSync(
      join(projDir, 'assets.yaml'),
      [
        '- id: bg_dock',
        '  type: bg',
        '  file: media/bg_dock.jpg',
        '  status: final',
        '- id: app_icon',
        '  type: image',
        '  file: media/app_icon.png',
        '  status: final',
        '',
      ].join('\n'),
      'utf8',
    );

    const webOut = join(makeTempDir('studio-icon-web-'), 'web');
    exportProject({
      projectDir: projDir,
      target: 'web-static',
      outDir: webOut,
      coverAsset: 'bg_dock',
      iconAsset: 'app_icon',
      playerDistDir: makeMockPlayerDist(),
    });
    expect(existsSync(join(webOut, 'favicon.png'))).toBe(true);
    expect(readFileSync(join(webOut, 'index.html'), 'utf8')).toContain('href="./favicon.png"');
    const webBundle = JSON.parse(readFileSync(join(webOut, 'bundle.json'), 'utf8')) as ExportBundle;
    expect(webBundle.meta.coverAsset).toBe('bg_dock');
    expect(webBundle.meta.iconAsset).toBe('app_icon');

    const pcOut = join(makeTempDir('studio-icon-pc-'), 'pc');
    exportProject({
      projectDir: projDir,
      target: 'desktop-tauri',
      outDir: pcOut,
      coverAsset: 'bg_dock',
      iconAsset: 'app_icon',
      playerDistDir: makeMockPlayerDist(),
    });
    expect(readFileSync(join(pcOut, 'src-tauri', 'icons', 'icon.png')).equals(fakePng)).toBe(true);
    const ico = readFileSync(join(pcOut, 'src-tauri', 'icons', 'icon.ico'));
    expect(ico[6]).toBe(64);
    expect(ico[7]).toBe(64);
  });
});
