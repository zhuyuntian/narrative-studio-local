/**
 * 游戏运行服端到端联调测试：
 * 启动真实 HTTP Mock 游戏运行服，验证 GameServerClient + RemoteSyncStore + RuntimeSession 的全部 6 项契约能力。
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compileExport, exportProject, startMockGameServer, type RunningMockGameServer } from '@studio/exporter';
import { createFromTemplate, writeProject } from '@studio/project';
import {
  GameServerClient,
  MemoryStore,
  RemoteSyncStore,
  resolveMedia,
  RuntimeSession,
  type HttpTransport,
} from '@studio/runtime';

const servers: RunningMockGameServer[] = [];
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const nodeFetchTransport: HttpTransport = async (req) => {
  const res = await fetch(req.url, {
    method: req.method,
    ...(req.headers ? { headers: req.headers } : {}),
    ...(req.body !== undefined ? { body: req.body } : {}),
  });
  return { status: res.status, body: await res.text() };
};

afterEach(async () => {
  while (servers.length) {
    const s = servers.pop();
    if (s) await s.close();
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('game-server: 游戏运行服标准契约端到端联调', () => {
  it('完整跑通 bootstrap、登录、云存档跨设备恢复、章节付费解锁、鉴权素材签名与全服选择统计', async () => {
    const mediaDir = makeTempDir('studio-gs-media-');
    writeFileSync(join(mediaDir, 'bg_dock.jpg'), Buffer.from('signed-image-bytes'));

    const mock = await startMockGameServer({
      port: 0,
      mediaDir,
      announcement: '公测开启！第一章免费',
      freeChapters: ['ch1'],
      mediaAuthRequired: true,
    });
    servers.push(mock);

    const projDir = makeTempDir('studio-gs-proj-');
    writeProject(projDir, createFromTemplate('drama', { id: 'qingwu_online', name: '青梧联网版' }));
    writeFileSync(
      join(projDir, 'assets.yaml'),
      ['- id: bg_dock', '  type: bg', '  file: media/bg_dock.jpg', '  status: final', ''].join('\n'),
      'utf8',
    );
    const compiled = compileExport({
      projectDir: projDir,
      target: 'web-static',
      mediaMode: 'remote',
      remoteBase: `${mock.url}/v1/games/qingwu_online/media/raw`,
    });

    // 1. 设备 A 启动：bootstrap + 账号登录 + 权益校验
    const clientA = new GameServerClient({
      apiBase: mock.url,
      gameId: 'qingwu_online',
      transport: nodeFetchTransport,
      nowMs: () => Date.now(),
      tokenStore: new MemoryStore(),
    });
    const boot = await clientA.bootstrap();
    expect(boot.maintenance).toBe(false);
    expect(boot.announcement).toBe('公测开启！第一章免费');
    expect(boot.mediaAuthRequired).toBe(true);

    const loginRes = await clientA.login({ provider: 'account', username: 'alice', password: 'secret' });
    expect(loginRes.token.length).toBeGreaterThan(10);
    expect(loginRes.player.nickname).toBe('alice');

    // 2. 章节付费权益校验 + 下单解锁 ch2
    await clientA.getEntitlements();
    expect(clientA.isChapterEntitled('ch1')).toBe(true);
    expect(clientA.isChapterEntitled('ch2')).toBe(false);

    const order = await clientA.createChapterOrder('ch2', 'web');
    expect(order.status).toBe('paid');
    expect(clientA.isChapterEntitled('ch2')).toBe(true);

    // 3. 鉴权素材签名 + 验证签名 URL 真实可读，无签名 403
    const signedUrls = await clientA.signMedia(['bg_dock.jpg']);
    const resolved = resolveMedia(compiled.exportBundle, 'bg_dock', { signedUrls });
    expect(resolved.url).toContain('sig=');
    const okRes = await fetch(resolved.url!);
    expect(okRes.status).toBe(200);
    expect(await okRes.text()).toBe('signed-image-bytes');

    const unsignedRes = await fetch(`${mock.url}/v1/games/qingwu_online/media/raw/bg_dock.jpg`);
    expect(unsignedRes.status).toBe(403);

    // 4. 云存档写入（设备 A）→ 换设备 B（空本地存储）登录同一账号恢复进度
    const localA = new MemoryStore();
    const storeA = new RemoteSyncStore(localA, clientA, compiled.exportBundle.contentHash);
    const sessionA = await RuntimeSession.open(compiled.exportBundle, {
      name: 'web',
      store: storeA,
      now: () => '2026-12-06T14:30:00Z',
      newSeed: () => 99,
    });
    await sessionA.updateSettings({ timerMode: 'relaxed' });
    for (let i = 0; i < 4; i++) {
      const snap = sessionA.getSnapshot();
      if ('finished' in snap.pending || !('options' in snap.pending)) break;
      const opt = snap.pending.options[0];
      if (!opt) break;
      await sessionA.act(opt.action);
    }
    const actionsBefore = sessionA.getSnapshot().state.actionCount;

    const clientB = new GameServerClient({
      apiBase: mock.url,
      gameId: 'qingwu_online',
      transport: nodeFetchTransport,
      nowMs: () => Date.now(),
    });
    await clientB.login({ provider: 'account', username: 'alice', password: 'secret' });
    const localB = new MemoryStore(); // 全新空设备
    const storeB = new RemoteSyncStore(localB, clientB, compiled.exportBundle.contentHash);
    const sessionB = await RuntimeSession.open(compiled.exportBundle, {
      name: 'web',
      store: storeB,
      now: () => '2026-12-06T14:35:00Z',
      newSeed: () => 123,
    });
    expect(sessionB.getSnapshot().state.actionCount).toBe(actionsBefore);
    expect(sessionB.getSnapshot().profile.settings.timerMode).toBe('relaxed');

    // 5. 选项上报与全服选择分布统计
    await clientA.sendEvents([{ type: 'choice', key: 'dock/c1', optionIndex: 0, at: '2026-12-06T14:30:00Z' }]);
    await clientA.sendEvents([{ type: 'choice', key: 'dock/c1', optionIndex: 0, at: '2026-12-06T14:30:01Z' }]);
    await clientB.sendEvents([{ type: 'choice', key: 'dock/c1', optionIndex: 1, at: '2026-12-06T14:30:02Z' }]);

    const stats = await clientA.getChoiceStats('dock/c1');
    expect(stats?.total).toBe(3);
    expect(stats?.options['0']).toBe(2);
    expect(stats?.options['1']).toBe(1);
  });

  it('导出包的 config.js 正确写入 gameServer 运行服配置', () => {
    const projDir = makeTempDir('studio-gs-export-');
    writeProject(projDir, createFromTemplate('drama', { id: 'demo_srv', name: '联网导出测试' }));
    const mockPlayer = makeTempDir('studio-gs-player-');
    writeFileSync(join(mockPlayer, 'index.html'), '<!doctype html><html><head><title>P</title></head><body></body></html>', 'utf8');
    mkdirSync(join(mockPlayer, 'assets'), { recursive: true });

    const outDir = join(makeTempDir('studio-gs-out-'), 'web');
    exportProject({
      projectDir: projDir,
      target: 'web-static',
      outDir,
      mediaMode: 'remote',
      remoteBase: 'https://cdn.example.com/media',
      gameServer: {
        apiBase: 'https://game-api.example.com',
        gameId: 'demo_srv',
        authMode: 'account',
        enableCloudSave: true,
        enableTelemetry: true,
        freeChapters: ['ch1'],
      },
      playerDistDir: mockPlayer,
    });

    const cfgText = readFileSync(join(outDir, 'config.js'), 'utf8');
    expect(cfgText).toContain('"apiBase": "https://game-api.example.com"');
    expect(cfgText).toContain('"gameId": "demo_srv"');
    expect(cfgText).toContain('"authMode": "account"');
    expect(cfgText).toContain('"freeChapters": [\n    "ch1"\n  ]');
  });
});
