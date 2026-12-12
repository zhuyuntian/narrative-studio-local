/** HTTP 接口与来源检查 */
import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { detectDesktopBuildEnv, EXPORT_TARGETS } from '@studio/exporter';
import { templates } from '@studio/project';
import type {
  CreateRequest,
  Created,
  DesktopExportOptions,
  ExportEnvInfo,
  ExportRequest,
  ExportTargetId,
  GameServerExportConfig,
  ImportStarted,
  MediaDeliveryMode,
  MiniGameExportOptions,
  Removed,
  ServerInfo,
  SteamExportOptions,
} from './contract.ts';
import { HttpError } from './errors.ts';
import type { Workspace } from './workspace.ts';

/** 一份剧情文档可能不小（几百个节点），留足余量 */
const MAX_JSON = 16 * 1024 * 1024;
/** 编辑器页面发出的写请求都带这个头；别的网站在不经预检的情况下带不上它 */
export const CLIENT_HEADER = 'x-studio';

/**
 * 服务只监听本机，但浏览器里任何网页都能向本机发请求，所以还要核对：
 * Host 必须是本机名（挡住把别的域名指到 127.0.0.1 的手法），带 Origin 时必须同源，写请求必须带专用请求头。
 */
export function checkRequest(req: IncomingMessage, port: number): void {
  const host = req.headers.host ?? '';
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (!allowed.includes(host)) throw new HttpError(403, '只接受本机地址的请求');
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://${host}`) throw new HttpError(403, '不接受来自其他网页的请求');
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD' && req.headers[CLIENT_HEADER] !== '1') {
    throw new HttpError(403, '缺少编辑器请求头');
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_JSON) throw new HttpError(413, '请求内容太大');
    chunks.push(chunk);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // 落到下面统一报错
  }
  throw new HttpError(400, '请求内容不是 JSON 对象');
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const positiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 10000;
/** 新建工程时的画面尺寸；格式不对就当没填 */
const screenOf = (v: unknown): { width: number; height: number } | undefined => {
  const r = (v ?? {}) as Record<string, unknown>;
  return positiveInt(r.width) && positiveInt(r.height) ? { width: r.width, height: r.height } : undefined;
};

async function route(workspace: Workspace, req: IncomingMessage, url: URL): Promise<unknown> {
  const method = req.method ?? 'GET';
  const parts = url.pathname.split('/').filter(Boolean).slice(1);
  const [head, id, sub] = parts;
  const is = (m: string, count: number) => method === m && parts.length === count;

  if (head === 'info' && is('GET', 1)) return { workspace: workspace.root } satisfies ServerInfo;
  if (head === 'templates' && is('GET', 1)) return templates;
  if (head === 'export-targets' && is('GET', 1)) return EXPORT_TARGETS;
  if (head === 'export-env' && is('GET', 1)) return { desktop: detectDesktopBuildEnv() } satisfies ExportEnvInfo;
  if (head === 'projects') {
    if (is('GET', 1)) return workspace.list();
    if (is('GET', 2)) return workspace.read(id ?? '');
    if (is('DELETE', 2)) return { trash: workspace.remove(id ?? '') } satisfies Removed;
    const docPath = url.searchParams.get('path') ?? '';
    if (sub === 'docs' && is('PUT', 3)) {
      const body = await readJson(req);
      if (!('value' in body)) throw new HttpError(400, '缺少文档内容');
      const base = typeof body.base === 'string' ? body.base : null;
      return workspace.saveDoc(id ?? '', docPath, body.value, base, body.force === true);
    }
    if (sub === 'docs' && is('DELETE', 3)) {
      workspace.deleteDoc(id ?? '', docPath, url.searchParams.get('base'), url.searchParams.get('force') === '1');
      return {};
    }
    if (sub === 'media' && is('GET', 3)) return workspace.mediaList(id ?? '');
    if (sub === 'media' && is('PUT', 3))
      return workspace.saveMedia(id ?? '', docPath, req, url.searchParams.get('force') === '1');
    if (sub === 'media' && is('DELETE', 3)) {
      workspace.deleteMedia(id ?? '', docPath);
      return {};
    }
    if (sub === 'trash' && is('POST', 3)) {
      const body = await readJson(req);
      workspace.keepInTrash(id ?? '', text(body.path), body.value);
      return {};
    }
    if (sub === 'exports' && is('GET', 3)) return workspace.exportState(id ?? '');
    if (sub === 'exports' && is('POST', 3)) {
      const body = await readJson(req);
      const target = text(body.target) as ExportTargetId;
      const mediaMode = text(body.mediaMode) as MediaDeliveryMode | '';
      const desktopRaw =
        body.desktop && typeof body.desktop === 'object' ? (body.desktop as Record<string, unknown>) : null;
      const desktop: DesktopExportOptions | undefined = desktopRaw
        ? {
            ...(text(desktopRaw.identifier) ? { identifier: text(desktopRaw.identifier) } : {}),
            buildInstaller: desktopRaw.buildInstaller === true,
          }
        : undefined;
      const mgRaw =
        body.minigame && typeof body.minigame === 'object' ? (body.minigame as Record<string, unknown>) : null;
      const minigame: MiniGameExportOptions | undefined =
        mgRaw && text(mgRaw.appId) ? { appId: text(mgRaw.appId) } : undefined;
      const steamRaw =
        body.steam && typeof body.steam === 'object' ? (body.steam as Record<string, unknown>) : null;
      const steam: SteamExportOptions | undefined = steamRaw
        ? {
            ...(positiveInt(steamRaw.appId) || (typeof steamRaw.appId === 'number' && Number.isInteger(steamRaw.appId) && steamRaw.appId > 0)
              ? { appId: steamRaw.appId }
              : {}),
            ...(typeof steamRaw.depotId === 'number' && Number.isInteger(steamRaw.depotId) && steamRaw.depotId > 0
              ? { depotId: steamRaw.depotId }
              : {}),
            ...(text(steamRaw.branch) ? { branch: text(steamRaw.branch) } : {}),
            requireSteam: steamRaw.requireSteam === true,
          }
        : undefined;
      const gsRaw =
        body.gameServer && typeof body.gameServer === 'object' ? (body.gameServer as Record<string, unknown>) : null;
      const authModeRaw = gsRaw ? text(gsRaw.authMode) : '';
      const freeChapters = gsRaw && Array.isArray(gsRaw.freeChapters)
        ? gsRaw.freeChapters.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined;
      const gameServer: GameServerExportConfig | undefined =
        gsRaw && text(gsRaw.apiBase)
          ? {
              apiBase: text(gsRaw.apiBase),
              ...(text(gsRaw.gameId) ? { gameId: text(gsRaw.gameId) } : {}),
              ...(authModeRaw === 'guest' || authModeRaw === 'account' || authModeRaw === 'platform'
                ? { authMode: authModeRaw }
                : {}),
              ...(typeof gsRaw.enableCloudSave === 'boolean' ? { enableCloudSave: gsRaw.enableCloudSave } : {}),
              ...(typeof gsRaw.enableTelemetry === 'boolean' ? { enableTelemetry: gsRaw.enableTelemetry } : {}),
              ...(freeChapters && freeChapters.length > 0 ? { freeChapters } : {}),
            }
          : undefined;
      const request: ExportRequest = {
        target,
        ...(mediaMode ? { mediaMode } : {}),
        ...(text(body.remoteBase) ? { remoteBase: text(body.remoteBase) } : {}),
        ...(text(body.title) ? { title: text(body.title) } : {}),
        ...(text(body.version) ? { version: text(body.version) } : {}),
        ...(text(body.coverAsset) ? { coverAsset: text(body.coverAsset) } : {}),
        ...(text(body.iconAsset) ? { iconAsset: text(body.iconAsset) } : {}),
        ...(desktop ? { desktop } : {}),
        ...(steam ? { steam } : {}),
        ...(minigame ? { minigame } : {}),
        ...(gameServer ? { gameServer } : {}),
        ...(body.bundle && typeof body.bundle === 'object' ? { bundle: body.bundle } : {}),
        forbidPlaceholders: body.forbidPlaceholders === true,
      };
      return workspace.runExport(id ?? '', request);
    }
    if (is('POST', 1)) {
      const body = await readJson(req);
      const screen = screenOf(body.screen);
      const request: CreateRequest = {
        template: text(body.template),
        name: text(body.name),
        dir: text(body.dir),
        ...(screen ? { screen } : {}),
      };
      return { dir: workspace.create(request) } satisfies Created;
    }
  }
  if (head === 'imports') {
    if (is('POST', 1)) return { importId: workspace.startImport() } satisfies ImportStarted;
    if (is('PUT', 3) && sub === 'files') {
      await workspace.addImportFile(id ?? '', url.searchParams.get('path') ?? '', req);
      return {};
    }
    if (is('POST', 3) && sub === 'finish') {
      const body = await readJson(req);
      return { dir: workspace.finishImport(id ?? '', text(body.dir)) } satisfies Created;
    }
    if (is('DELETE', 2)) {
      workspace.cancelImport(id ?? '');
      return {};
    }
  }
  throw new HttpError(404, '没有这个接口');
}

/** 解析 Range: bytes=a-b（只支持一段）；不合法时返回 null */
export function parseRange(header: string, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    // 最后 n 个字节
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : null;
}

/** GET /api/projects/<dir>/media/file?path=…：预览用，支持断点读取（视频拖动进度条要用） */
function sendMedia(workspace: Workspace, req: IncomingMessage, res: ServerResponse, dir: string, rel: string): void {
  const file = workspace.openMedia(dir, rel);
  const headers = {
    'content-type': file.type,
    'accept-ranges': 'bytes',
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
  };
  const header = req.headers.range;
  if (header === undefined) {
    res.writeHead(200, { ...headers, 'content-length': file.size });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file.abs).pipe(res);
    return;
  }
  const range = parseRange(header, file.size);
  if (!range) {
    res.writeHead(416, { ...headers, 'content-range': `bytes */${file.size}` });
    res.end();
    return;
  }
  res.writeHead(206, {
    ...headers,
    'content-length': range.end - range.start + 1,
    'content-range': `bytes ${range.start}-${range.end}/${file.size}`,
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file.abs, range).pipe(res);
}

export async function handleApi(
  workspace: Workspace,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  try {
    const parts = url.pathname.split('/').filter(Boolean);
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      parts.length === 5 &&
      parts[1] === 'projects' &&
      parts[3] === 'exports' &&
      parts[4] === 'file'
    ) {
      const zip = workspace.openExportZip(parts[2] ?? '', url.searchParams.get('name') ?? '');
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-length': zip.size,
        'content-disposition': `attachment; filename="${zip.name}"`,
        'cache-control': 'no-store',
      });
      if (req.method === 'HEAD') res.end();
      else createReadStream(zip.abs).pipe(res);
      return;
    }
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      parts.length === 5 &&
      parts[1] === 'projects' &&
      parts[3] === 'media' &&
      parts[4] === 'file'
    ) {
      sendMedia(workspace, req, res, parts[2] ?? '', url.searchParams.get('path') ?? '');
      return;
    }
    sendJson(res, 200, await route(workspace, req, url));
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    const status = e instanceof HttpError ? e.status : 500;
    const code = e instanceof HttpError && e.code ? { code: e.code } : {};
    sendJson(res, status, { error: e instanceof HttpError ? e.message : '服务内部错误，详情见服务窗口', ...code });
  }
}
