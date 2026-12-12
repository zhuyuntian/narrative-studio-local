/** 本机服务：工程的新建、读取、按文档保存、导入，以及来源与路径限制 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { importableSegments } from '@studio/project';
import {
  parseRange,
  startStudio,
  Workspace,
  type MediaFile,
  type ProjectDetail,
  type ProjectSummary,
  type Studio,
} from '@studio/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'studio-server-'));
const workspace = join(root, 'workspace');
let studio: Studio;

beforeAll(async () => {
  studio = await startStudio({ workspace, port: 0 });
});
afterAll(async () => {
  await studio.close();
  rmSync(root, { recursive: true, force: true });
});

interface Reply {
  status: number;
  body: unknown;
}

function send(
  method: string,
  path: string,
  options: { body?: unknown; raw?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  const payload = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: studio.port,
        method,
        path,
        headers: { 'x-studio': '1', host: `localhost:${studio.port}`, ...options.headers },
      },
      (res) => {
        let text = '';
        res.on('data', (c: Buffer) => (text += c.toString('utf8')));
        res.on('end', () => done({ status: res.statusCode ?? 0, body: JSON.parse(text || 'null') as unknown }));
      },
    );
    req.on('error', fail);
    req.end(payload);
  });
}

/** 读二进制回复（素材文件） */
function fetchRaw(
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: studio.port,
        method: 'GET',
        path,
        headers: { host: `localhost:${studio.port}`, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', fail);
    req.end();
  });
}

const projects = async () => (await send('GET', '/api/projects')).body as ProjectSummary[];

describe('工程', () => {
  it('新建两个工程，互不影响', async () => {
    expect(await projects()).toEqual([]);
    expect(
      (await send('POST', '/api/projects', { body: { template: 'drama', name: '雨夜', dir: 'rain' } })).body,
    ).toEqual({ dir: 'rain' });
    const second = (await send('POST', '/api/projects', { body: { template: 'dating', name: '同窗' } })).body as {
      dir: string;
    };
    expect(second.dir).toMatch(/^game_[a-f0-9]{6}$/);

    const list = await projects();
    expect(list.map((p) => [p.name, p.errors, p.warnings])).toEqual(
      expect.arrayContaining([
        ['雨夜', 0, 0],
        ['同窗', 0, 0],
      ]),
    );

    const before = JSON.stringify((await send('GET', `/api/projects/${second.dir}`)).body);
    writeFileSync(join(workspace, 'rain', 'flows', 'chapter1.yaml'), '- id: chapter1\n  owner: common\n');
    expect((await projects()).find((p) => p.dir === 'rain')?.errors).toBeGreaterThan(0);
    expect(JSON.stringify((await send('GET', `/api/projects/${second.dir}`)).body)).toBe(before);
  });

  it('读取到的是原始数据；YAML 写坏时指出文件和行号', async () => {
    writeFileSync(join(workspace, 'rain', 'flows', 'memory.yaml'), '- id: memory\n  owner: [\n');
    const detail = (await send('GET', '/api/projects/rain')).body as ProjectDetail;
    expect(detail.path).toBe(join(workspace, 'rain'));
    expect(detail.docs['flows/chapter1.yaml']?.value).toEqual([{ id: 'chapter1', owner: 'common' }]);
    expect(detail.docs['flows/memory.yaml']).toEqual({ revision: expect.any(String), broken: true });
    expect(detail.issues[0]?.loc).toEqual({ file: 'flows/memory.yaml', line: expect.any(Number) });
  });

  it('新建时带画面尺寸就写进 project.yaml；格式不对的尺寸当没填', async () => {
    const create = (body: unknown) => send('POST', '/api/projects', { body });
    expect(
      (await create({ template: 'blank', name: '竖屏', dir: 'tall', screen: { width: 1080, height: 1920 } })).status,
    ).toBe(200);
    expect(
      (await create({ template: 'blank', name: '乱填', dir: 'odd', screen: { width: -1, height: 'x' } })).status,
    ).toBe(200);
    const manifest = async (dir: string) =>
      ((await send('GET', `/api/projects/${dir}`)).body as ProjectDetail).docs['project.yaml']?.value as Record<
        string,
        unknown
      >;
    expect((await manifest('tall')).screen).toEqual({ width: 1080, height: 1920 });
    expect((await manifest('odd')).screen).toBeUndefined();
    rmSync(join(workspace, 'tall'), { recursive: true, force: true });
    rmSync(join(workspace, 'odd'), { recursive: true, force: true });
  });

  it('拒绝重名、非法文件夹名、未知模板、空名称', async () => {
    const create = (body: unknown) => send('POST', '/api/projects', { body });
    expect((await create({ template: 'blank', name: 'x', dir: 'rain' })).status).toBe(409);
    expect((await create({ template: 'blank', name: 'x', dir: '../out' })).status).toBe(400);
    expect((await create({ template: 'nope', name: 'x', dir: 'n1' })).status).toBe(400);
    expect((await create({ template: 'blank', name: '  ', dir: 'n2' })).status).toBe(400);
    expect((await send('GET', '/api/projects/..%2F..')).status).toBe(400);
    expect((await send('GET', '/api/projects/missing')).status).toBe(404);
    expect(readdirSync(root)).toEqual(['workspace']);
  });

  it('删除工程：整个文件夹移进工作区的 .trash/，列表里不再有；不存在或名字非法时拒绝', async () => {
    await send('POST', '/api/projects', { body: { template: 'blank', name: '要删的', dir: 'gone' } });
    const reply = await send('DELETE', '/api/projects/gone');
    expect(reply.status).toBe(200);
    const trash = (reply.body as { trash: string }).trash;
    expect(trash).toMatch(/^\.trash\/[^/]+\/gone$/);
    expect(existsSync(join(workspace, 'gone'))).toBe(false);
    expect(existsSync(join(workspace, ...trash.split('/'), 'project.yaml'))).toBe(true);
    expect((await projects()).map((p) => p.dir)).not.toContain('gone');
    expect((await send('DELETE', '/api/projects/gone')).status).toBe(404);
    expect((await send('DELETE', '/api/projects/..%2F..')).status).toBe(400);
  });
});

describe('按文档保存', () => {
  const docUrl = (path: string) => `/api/projects/save_me/docs?path=${encodeURIComponent(path)}`;
  const detail = async () => (await send('GET', '/api/projects/save_me')).body as ProjectDetail;
  const flow = {
    id: 'chapter1',
    owner: 'common',
    kind: 'chapter',
    start: 'n1',
    nodes: { n1: { type: 'scene', steps: [{ narration: '改过了' }], next: 'end' } },
  };

  beforeAll(async () => {
    await send('POST', '/api/projects', { body: { template: 'blank', name: '保存', dir: 'save_me' } });
  });

  it('带着读到的修订号保存；修订号随内容变化', async () => {
    const before = (await detail()).docs['flows/chapter1.yaml']!;
    const saved = await send('PUT', docUrl('flows/chapter1.yaml'), { body: { value: [flow], base: before.revision } });
    expect(saved.status).toBe(200);
    const { revision } = saved.body as { revision: string };
    expect(revision).not.toBe(before.revision);
    const after = await detail();
    expect(after.docs['flows/chapter1.yaml']).toEqual({ revision, value: [flow] });
    expect(readFileSync(join(workspace, 'save_me', 'flows', 'chapter1.yaml'), 'utf8')).toContain('narration: 改过了');
    expect(readdirSync(join(workspace, 'save_me', 'flows'))).toEqual(['chapter1.yaml']);
  });

  it('文件在编辑器外被改过、被删掉或已存在时拒绝，force 才覆盖', async () => {
    const { revision } = (await detail()).docs['flows/chapter1.yaml']!;
    const file = join(workspace, 'save_me', 'flows', 'chapter1.yaml');
    writeFileSync(file, '- id: chapter1\n');
    const stale = await send('PUT', docUrl('flows/chapter1.yaml'), { body: { value: [flow], base: revision } });
    expect(stale).toMatchObject({ status: 409, body: { code: 'conflict' } });
    expect(readFileSync(file, 'utf8')).toBe('- id: chapter1\n');
    expect((await send('PUT', docUrl('flows/chapter1.yaml'), { body: { value: [flow], base: null } })).status).toBe(
      409,
    );
    expect(
      (await send('PUT', docUrl('flows/chapter1.yaml'), { body: { value: [flow], base: revision, force: true } }))
        .status,
    ).toBe(200);
    expect((await send('PUT', docUrl('flows/gone.yaml'), { body: { value: [], base: 'abc' } })).status).toBe(409);
  });

  it('新建与删除：删除是移进 .trash/，坐标文件按 JSON 写', async () => {
    expect(
      (
        await send('PUT', docUrl('layout/chapter1.json'), {
          body: { value: { nodes: { n1: { x: 1, y: 2 } } }, base: null },
        })
      ).status,
    ).toBe(200);
    expect(JSON.parse(readFileSync(join(workspace, 'save_me', 'layout', 'chapter1.json'), 'utf8'))).toEqual({
      nodes: { n1: { x: 1, y: 2 } },
    });
    const { revision } = (await send('PUT', docUrl('flows/extra.yaml'), { body: { value: [], base: null } })).body as {
      revision: string;
    };
    expect((await send('DELETE', `${docUrl('flows/extra.yaml')}&base=wrong`)).status).toBe(409);
    expect((await send('DELETE', `${docUrl('flows/extra.yaml')}&base=${revision}`)).status).toBe(200);
    expect(existsSync(join(workspace, 'save_me', 'flows', 'extra.yaml'))).toBe(false);
    expect((await send('DELETE', `${docUrl('flows/extra.yaml')}&base=${revision}`)).status).toBe(200);
    expect(
      (await send('POST', '/api/projects/save_me/trash', { body: { path: 'flows/part.yaml', value: [flow] } })).status,
    ).toBe(200);
    const trash = join(workspace, 'save_me', '.trash');
    const kept = readdirSync(trash).flatMap((d) => readdirSync(join(trash, d, 'flows')));
    expect(kept.sort()).toEqual(['extra.yaml', 'part.yaml']);
    expect(Object.keys((await detail()).docs)).not.toContain('flows/extra.yaml');
  });

  it('只能写工程格式里的文档，不能写素材、越界路径或别的文件', async () => {
    for (const path of [
      'media/a.png',
      '../x.yaml',
      'flows/../../x.yaml',
      'notes.txt',
      '.trash/a.yaml',
      'layout/a.yaml',
      'flows\\a.yaml',
    ]) {
      expect((await send('PUT', docUrl(path), { body: { value: 1, base: null } })).status, path).toBe(400);
    }
    expect((await send('PUT', docUrl('flows/a.yaml'), { body: { base: null } })).status).toBe(400);
    expect(
      (await send('PUT', '/api/projects/missing/docs?path=project.yaml', { body: { value: 1, base: null } })).status,
    ).toBe(404);
    expect(existsSync(join(root, 'x.yaml'))).toBe(false);
  });
});

describe('素材文件', () => {
  const mediaUrl = (path: string, extra = '') =>
    `/api/projects/media_me/media?path=${encodeURIComponent(path)}${extra}`;
  const fileUrl = (path: string) => `/api/projects/media_me/media/file?path=${encodeURIComponent(path)}`;
  const bytes = 'ABCDEFGHIJ';

  beforeAll(async () => {
    await send('POST', '/api/projects', { body: { template: 'blank', name: '素材', dir: 'media_me' } });
  });

  it('导入后出现在工程详情和素材列表里；同名文件要 force 才覆盖', async () => {
    expect((await send('PUT', mediaUrl('media/bg/雨夜.png'), { raw: bytes })).body).toEqual({
      path: 'media/bg/雨夜.png',
      size: 10,
    });
    expect(readFileSync(join(workspace, 'media_me', 'media', 'bg', '雨夜.png'), 'utf8')).toBe(bytes);
    expect(((await send('GET', '/api/projects/media_me')).body as ProjectDetail).media).toEqual([
      { path: 'media/bg/雨夜.png', size: 10 },
    ]);
    expect((await send('PUT', mediaUrl('media/bg/雨夜.png'), { raw: 'x' })).status).toBe(409);
    expect((await send('PUT', mediaUrl('media/bg/雨夜.png', '&force=1'), { raw: bytes })).status).toBe(200);
    expect(readdirSync(join(workspace, 'media_me', '.trash'))).toHaveLength(1);
    rmSync(join(workspace, 'media_me', '.trash'), { recursive: true });
    expect(((await send('GET', '/api/projects/media_me/media')).body as MediaFile[]).map((m) => m.path)).toEqual([
      'media/bg/雨夜.png',
    ]);
  });

  it('读取时带类型，支持 Range', async () => {
    const whole = await fetchRaw(fileUrl('media/bg/雨夜.png'));
    expect(whole.status).toBe(200);
    expect(whole.headers['content-type']).toBe('image/png');
    expect(whole.body.toString()).toBe(bytes);
    const part = await fetchRaw(fileUrl('media/bg/雨夜.png'), { range: 'bytes=2-4' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-4/10');
    expect(part.body.toString()).toBe('CDE');
    expect((await fetchRaw(fileUrl('media/bg/雨夜.png'), { range: 'bytes=20-' })).status).toBe(416);
    expect((await fetchRaw(fileUrl('media/none.png'))).status).toBe(404);
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=5-', 10)).toEqual({ start: 5, end: 9 });
    expect(parseRange('bytes=1-2,4-5', 10)).toBeNull();
  });

  it('只收 media/ 下认识的格式，不能越界', async () => {
    for (const path of [
      'media/a.js',
      'media/a.gif',
      'flows/a.png',
      'project.yaml',
      'media/../project.yaml',
      'media/x/../../a.png',
      'media',
    ]) {
      expect((await send('PUT', mediaUrl(path), { raw: 'x' })).status, path).toBe(400);
    }
    expect((await fetchRaw(fileUrl('project.yaml'))).status).toBe(400);
    expect((await send('PUT', '/api/projects/nobody/media?path=media%2Fa.png', { raw: 'x' })).status).toBe(404);
  });

  it('超过上限被拒绝，不留下半截文件', async () => {
    const direct = new Workspace(workspace);
    await expect(
      direct.saveMedia('media_me', 'media/big.mp4', Readable.from([Buffer.alloc(20)]), false, 10),
    ).rejects.toThrow(/太大/);
    expect(existsSync(join(workspace, 'media_me', 'media', 'big.mp4'))).toBe(false);
    expect(readdirSync(join(workspace, 'media_me', 'media'))).toEqual(['bg']);
  });

  it('删除是移进 .trash/', async () => {
    expect((await send('DELETE', mediaUrl('media/bg/雨夜.png'))).status).toBe(200);
    expect(existsSync(join(workspace, 'media_me', 'media', 'bg', '雨夜.png'))).toBe(false);
    const trash = join(workspace, 'media_me', '.trash');
    const [stamp] = readdirSync(trash);
    expect(readFileSync(join(trash, stamp!, 'media', 'bg', '雨夜.png'), 'utf8')).toBe(bytes);
    expect((await send('DELETE', mediaUrl('media/bg/雨夜.png'))).status).toBe(200);
  });
});

describe('来源限制', () => {
  const create = { body: { template: 'blank', name: 'x', dir: 'blocked' } };

  it('别的域名、别的网页来源、缺少请求头的写请求都被拒绝', async () => {
    expect((await send('GET', '/api/projects', { headers: { host: `evil.example:${studio.port}` } })).status).toBe(403);
    expect((await send('GET', '/api/projects', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await send('POST', '/api/projects', { ...create, headers: { 'x-studio': '' } })).status).toBe(403);
    expect(existsSync(join(workspace, 'blocked'))).toBe(false);
  });

  it('同源请求通过', async () => {
    const origin = `http://localhost:${studio.port}`;
    expect((await send('GET', '/api/projects', { headers: { origin } })).status).toBe(200);
  });
});

describe('导入工程文件夹', () => {
  const manifest = 'format: 1\nid: rain\nname: 导入的\nversion: "1"\nentry: a\n';
  const flows =
    '- { id: a, owner: common, kind: chapter, start: n1, nodes: { n1: { type: scene, steps: [{ narration: 嗨 }], next: end } } }\n';
  const begin = async () => ((await send('POST', '/api/imports')).body as { importId: string }).importId;
  const put = (id: string, path: string, raw: string) =>
    send('PUT', `/api/imports/${id}/files?path=${encodeURIComponent(path)}`, { raw });

  it('上传文件后生成新工程，重名时自动改名', async () => {
    const id = await begin();
    expect((await put(id, 'project.yaml', manifest)).status).toBe(200);
    expect((await put(id, 'flows/a.yaml', flows)).status).toBe(200);
    expect((await projects()).map((p) => p.dir)).not.toContain(`.import-${id}`);
    expect((await send('POST', `/api/imports/${id}/finish`, { body: {} })).body).toEqual({ dir: 'rain_2' });
    expect(readFileSync(join(workspace, 'rain_2', 'flows', 'a.yaml'), 'utf8')).toBe(flows);
    expect((await projects()).find((p) => p.dir === 'rain_2')).toMatchObject({ name: '导入的', errors: 0 });
  });

  it('不是工程文件夹时拒绝并清掉暂存', async () => {
    const id = await begin();
    await put(id, 'flows/a.yaml', flows);
    expect((await send('POST', `/api/imports/${id}/finish`, { body: {} })).status).toBe(400);
    expect(readdirSync(workspace).filter((d) => d.startsWith('.import-'))).toEqual([]);
  });

  it('越界路径和不认识的文件不接收', async () => {
    const id = await begin();
    for (const path of [
      '../x.yaml',
      'flows/../../x.yaml',
      '/etc/x.yaml',
      'C:/x.yaml',
      'flows\\x.yaml',
      'run.exe',
      'media/a.js',
      'flows/con.yaml',
    ]) {
      expect((await put(id, path, 'x')).status, path).toBe(400);
    }
    expect((await send('DELETE', `/api/imports/${id}`)).status).toBe(200);
    expect((await put(id, 'project.yaml', 'x')).status).toBe(404);
    expect((await put('..', 'project.yaml', 'x')).status).not.toBe(200);
    expect(readdirSync(root)).toEqual(['workspace']);
  });

  it('超过大小上限的文件被拒绝', async () => {
    const direct = new Workspace(workspace);
    const id = direct.startImport();
    await expect(direct.addImportFile(id, 'media/a.mp3', Readable.from([Buffer.alloc(20)]), 10)).rejects.toThrow(
      /太大/,
    );
    direct.cancelImport(id);
  });

  it('白名单只认工程格式里的位置', () => {
    expect(importableSegments('media/bg/雨夜.jpg')).toEqual(['media', 'bg', '雨夜.jpg']);
    expect(importableSegments('project.yaml')).toEqual(['project.yaml']);
    expect(importableSegments('notes.txt')).toBeNull();
    expect(importableSegments('flows/.hidden/')).toBeNull();
  });
});
