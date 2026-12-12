/**
 * 本地 Mock 游戏运行服（完整实现 docs/GAME_SERVER_API.md v1 契约）。
 * 用于：
 * 1. 导出游戏后本机直接联调登录、云存档、付费解锁、鉴权素材签名、公告维护与全服选择比例；
 * 2. 作为后期 .NET 8 游戏运行服实现的参考基准。
 */
import { createHmac, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import type { BootstrapResponse, EntitlementsResponse, PlayerIdentity } from '@studio/runtime';

export interface MockGameServerOptions {
  port?: number;
  host?: string;
  /** 可选：本地素材目录，用于实际返回经 /media/sign 签出的文件 */
  mediaDir?: string;
  /** 可选：对外素材基地址；不填则指向本服务自身的 /v1/games/:gameId/media/raw */
  mediaBase?: string;
  maintenance?: boolean;
  maintenanceMessage?: string;
  announcement?: string;
  freeChapters?: string[];
  mediaAuthRequired?: boolean;
}

interface SessionEntry {
  player: PlayerIdentity;
  gameId: string;
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
};

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of req as AsyncIterable<Uint8Array>) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'Content-Type, Authorization',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

export interface RunningMockGameServer {
  server: Server;
  url: string;
  port: number;
  close(): Promise<void>;
}

export async function startMockGameServer(options: MockGameServerOptions = {}): Promise<RunningMockGameServer> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4700;
  const signSecret = randomBytes(16).toString('hex');

  const tokens = new Map<string, SessionEntry>();
  const storage = new Map<string, { value: string; updatedAt: string }>();
  const entitlements = new Map<string, EntitlementsResponse>();
  const choiceStats = new Map<string, { total: number; options: Record<string, number> }>();
  let orderSeq = 1;

  const authOf = (req: IncomingMessage, gameId: string): SessionEntry | null => {
    const header = req.headers.authorization ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!m?.[1]) return null;
    const entry = tokens.get(m[1]);
    return entry && entry.gameId === gameId ? entry : null;
  };

  const getEnt = (gameId: string, playerId: string): EntitlementsResponse => {
    const key = `${gameId}:${playerId}`;
    let ent = entitlements.get(key);
    if (!ent) {
      ent = { allUnlocked: false, chapters: [...(options.freeChapters ?? [])], products: [] };
      entitlements.set(key, ent);
    }
    return ent;
  };

  const makeSig = (gameId: string, rel: string, exp: number): string =>
    createHmac('sha256', signSecret).update(`${gameId}:${rel}:${exp}`).digest('hex').slice(0, 24);

  const server = createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'Content-Type, Authorization',
        'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    void (async () => {
      const origin = `http://${req.headers.host ?? `${host}:${port}`}`;
      const url = new URL(req.url ?? '/', origin);
      const parts = url.pathname.split('/').filter(Boolean);

      if (url.pathname === '/healthz') {
        sendJson(res, 200, { ok: true, service: 'narrative-studio-mock-game-server' });
        return;
      }

      // /v1/games/{gameId}/...
      if (parts[0] !== 'v1' || parts[1] !== 'games' || !parts[2]) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: '接口不存在' });
        return;
      }

      const gameId = decodeURIComponent(parts[2]);
      const rest = parts.slice(3);
      const method = req.method ?? 'GET';

      // 1. GET /bootstrap
      if (method === 'GET' && rest.length === 1 && rest[0] === 'bootstrap') {
        const boot: BootstrapResponse = {
          gameId,
          maintenance: options.maintenance === true,
          ...(options.maintenanceMessage ? { maintenanceMessage: options.maintenanceMessage } : {}),
          ...(options.announcement ? { announcement: options.announcement } : {}),
          minClientVersion: '0.1.0',
          latestVersion: '1.0.0',
          mediaBase: options.mediaBase ?? `${origin}/v1/games/${encodeURIComponent(gameId)}/media/raw`,
          mediaAuthRequired: options.mediaAuthRequired ?? true,
          ...(options.freeChapters ? { freeChapters: options.freeChapters } : {}),
        };
        sendJson(res, 200, boot);
        return;
      }

      // 2. POST /auth/login
      if (method === 'POST' && rest.length === 2 && rest[0] === 'auth' && rest[1] === 'login') {
        const body = await readJsonBody(req);
        const provider = typeof body.provider === 'string' ? body.provider : 'guest';
        let playerId: string;
        let nickname: string;
        if (provider === 'account') {
          const username = typeof body.username === 'string' ? body.username.trim() : '';
          const password = typeof body.password === 'string' ? body.password : '';
          if (!username || !password) {
            sendJson(res, 400, { code: 'INVALID_CREDENTIALS', message: '请输入账号和密码' });
            return;
          }
          playerId = `acc_${username}`;
          nickname = username;
        } else if (provider === 'wechat' || provider === 'douyin') {
          const code = typeof body.code === 'string' ? body.code : 'mock';
          playerId = `${provider}_${code.slice(0, 12)}`;
          nickname = `${provider === 'wechat' ? '微信' : '抖音'}玩家`;
        } else if (provider === 'steam') {
          const ticket = typeof body.ticket === 'string' ? body.ticket : 'mock';
          playerId = `steam_${ticket.slice(0, 12)}`;
          nickname = 'Steam玩家';
        } else {
          const deviceId = typeof body.deviceId === 'string' && body.deviceId ? body.deviceId : 'guest_default';
          playerId = `guest_${deviceId}`;
          nickname = `游客_${deviceId.slice(-4)}`;
        }
        const token = randomBytes(24).toString('hex');
        const player: PlayerIdentity = { id: playerId, nickname, provider };
        tokens.set(token, { player, gameId });
        sendJson(res, 200, { token, expiresIn: 86400, player });
        return;
      }

      // 公开或带签名的媒体文件读取：GET /media/raw/<rel>?exp=...&sig=...
      if (method === 'GET' && rest[0] === 'media' && rest[1] === 'raw' && rest.length >= 3) {
        const rel = rest.slice(2).map(decodeURIComponent).join('/');
        const exp = Number(url.searchParams.get('exp') ?? '0');
        const sig = url.searchParams.get('sig') ?? '';
        if (options.mediaAuthRequired !== false) {
          if (!exp || exp < Math.floor(Date.now() / 1000) || sig !== makeSig(gameId, rel, exp)) {
            sendJson(res, 403, { code: 'INVALID_SIGNATURE', message: '素材签名无效或已过期' });
            return;
          }
        }
        if (!options.mediaDir) {
          sendJson(res, 404, { code: 'NO_MEDIA_DIR', message: 'Mock 服务未挂载本地素材目录' });
          return;
        }
        const root = normalize(options.mediaDir);
        const abs = normalize(join(root, rel));
        if (!abs.startsWith(root + sep) || !existsSync(abs) || !statSync(abs).isFile()) {
          sendJson(res, 404, { code: 'MEDIA_NOT_FOUND', message: `找不到素材：${rel}` });
          return;
        }
        const st = statSync(abs);
        res.writeHead(200, {
          'content-type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
          'content-length': st.size,
          'accept-ranges': 'bytes',
          'access-control-allow-origin': '*',
        });
        createReadStream(abs).pipe(res);
        return;
      }

      // 以下接口均需登录鉴权
      const session = authOf(req, gameId);
      if (!session) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', message: '请先登录' });
        return;
      }

      // 3. GET/PUT/DELETE /storage/{slot}
      if (rest.length === 2 && rest[0] === 'storage' && (rest[1] === 'save' || rest[1] === 'profile')) {
        const slotKey = `${gameId}:${session.player.id}:${rest[1]}`;
        if (method === 'GET') {
          const hit = storage.get(slotKey);
          if (!hit) {
            sendJson(res, 404, { code: 'SLOT_EMPTY', message: '云端尚无存档' });
            return;
          }
          sendJson(res, 200, hit);
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          if (typeof body.value !== 'string') {
            sendJson(res, 400, { code: 'INVALID_VALUE', message: '缺少存档内容 value' });
            return;
          }
          const updatedAt = new Date().toISOString();
          storage.set(slotKey, { value: body.value, updatedAt });
          sendJson(res, 200, { ok: true, updatedAt });
          return;
        }
        if (method === 'DELETE') {
          storage.delete(slotKey);
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // 4. GET /entitlements & POST /orders
      if (method === 'GET' && rest.length === 1 && rest[0] === 'entitlements') {
        sendJson(res, 200, getEnt(gameId, session.player.id));
        return;
      }
      if (method === 'POST' && rest.length === 1 && rest[0] === 'orders') {
        const body = await readJsonBody(req);
        const chapterId = typeof body.chapterId === 'string' ? body.chapterId.trim() : '';
        if (!chapterId) {
          sendJson(res, 400, { code: 'INVALID_CHAPTER', message: '缺少 chapterId' });
          return;
        }
        const ent = getEnt(gameId, session.player.id);
        if (!ent.chapters.includes(chapterId)) ent.chapters.push(chapterId);
        const prod = `chapter_${chapterId}`;
        if (!ent.products.includes(prod)) ent.products.push(prod);
        sendJson(res, 200, {
          orderId: `mock_ord_${orderSeq++}`,
          status: 'paid',
          entitlements: ent,
        });
        return;
      }

      // 5. POST /media/sign
      if (method === 'POST' && rest.length === 2 && rest[0] === 'media' && rest[1] === 'sign') {
        const body = await readJsonBody(req);
        const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === 'string') : [];
        const expiresIn = 300;
        const exp = Math.floor(Date.now() / 1000) + expiresIn;
        const base = (options.mediaBase ?? `${origin}/v1/games/${encodeURIComponent(gameId)}/media/raw`).replace(/\/+$/, '');
        const urls: Record<string, string> = {};
        for (const p of paths) {
          const clean = p.replace(/^\/+/, '').replace(/^media\//, '');
          const encoded = clean.split('/').map(encodeURIComponent).join('/');
          urls[clean] = `${base}/${encoded}?exp=${exp}&sig=${makeSig(gameId, clean, exp)}`;
        }
        sendJson(res, 200, { urls, expiresIn });
        return;
      }

      // 6. POST /telemetry/events & GET /stats/choices
      if (method === 'POST' && rest.length === 2 && rest[0] === 'telemetry' && rest[1] === 'events') {
        const body = await readJsonBody(req);
        const events = Array.isArray(body.events) ? body.events : [];
        for (const rawEv of events) {
          if (!rawEv || typeof rawEv !== 'object') continue;
          const ev = rawEv as Record<string, unknown>;
          if (ev.type === 'choice' && typeof ev.key === 'string' && typeof ev.optionIndex === 'number') {
            const statKey = `${gameId}:${ev.key}`;
            let stat = choiceStats.get(statKey);
            if (!stat) {
              stat = { total: 0, options: {} };
              choiceStats.set(statKey, stat);
            }
            stat.total += 1;
            const k = String(ev.optionIndex);
            stat.options[k] = (stat.options[k] ?? 0) + 1;
          }
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && rest.length === 2 && rest[0] === 'stats' && rest[1] === 'choices') {
        const key = url.searchParams.get('key') ?? '';
        const stat = choiceStats.get(`${gameId}:${key}`) ?? { total: 0, options: {} };
        sendJson(res, 200, { key, total: stat.total, options: stat.options });
        return;
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: `未定义的接口：${method} ${url.pathname}` });
    })().catch((err: unknown) => {
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : '服务内部错误' });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    server,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
