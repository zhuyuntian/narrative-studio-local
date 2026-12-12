/**
 * 游戏运行服标准客户端 SDK（纯 TypeScript，零 DOM / Node 依赖，对应 docs/GAME_SERVER_API.md v1）。
 * 浏览器、Tauri 桌面/Steam、微信/抖音小游戏通过注入 HttpTransport（fetch / wx.request / tt.request）共用同一套实现。
 */
import type { KeyValueStore } from './adapter.ts';

export type GameAuthMode = 'guest' | 'account' | 'platform';

export interface GameServerConfig {
  /** 游戏运行服基地址，如 https://game-api.example.com；留空则纯本地单机运行 */
  apiBase?: string;
  /** 游戏标识，默认取工程 manifest.id */
  gameId?: string;
  /** 登录方式：guest 自动游客、account 账号密码弹窗、platform 微信/抖音/Steam 平台静默登录 */
  authMode?: GameAuthMode;
  /** 是否开启云存档同步（本地缓存兜底），默认 true */
  enableCloudSave?: boolean;
  /** 是否开启选项与结局埋点及全服选择比例展示，默认 true */
  enableTelemetry?: boolean;
  /** 免费章节 ID 列表；留空数组表示全部免费，非空时其余章节需查权益解锁 */
  freeChapters?: string[];
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  body: string;
}

export type HttpTransport = (req: HttpRequest) => Promise<HttpResponse>;

export interface BootstrapResponse {
  gameId: string;
  maintenance: boolean;
  maintenanceMessage?: string;
  announcement?: string;
  minClientVersion?: string;
  latestVersion?: string;
  mediaBase?: string;
  mediaAuthRequired?: boolean;
  freeChapters?: string[];
}

export type LoginRequest =
  | { provider: 'guest'; deviceId: string }
  | { provider: 'account'; username: string; password: string }
  | { provider: 'wechat'; code: string }
  | { provider: 'douyin'; code: string }
  | { provider: 'steam'; ticket: string };

export interface PlayerIdentity {
  id: string;
  nickname: string;
  provider: string;
}

export interface LoginResponse {
  token: string;
  expiresIn: number;
  player: PlayerIdentity;
}

export interface EntitlementsResponse {
  allUnlocked: boolean;
  chapters: string[];
  products: string[];
}

export interface CreateOrderResponse {
  orderId: string;
  status: 'paid' | 'pending' | 'failed';
  payUrl?: string;
  entitlements?: EntitlementsResponse;
}

export interface TelemetryEvent {
  type: 'session_start' | 'choice' | 'ending' | 'chapter_clear';
  key: string;
  optionIndex?: number;
  contentHash?: string;
  at: string;
}

export interface ChoiceStatsResponse {
  key: string;
  total: number;
  /** optionIndex 字符串 -> 选择人数 */
  options: Record<string, number>;
}

export class GameServerError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface GameServerClientOptions {
  apiBase: string;
  gameId: string;
  transport: HttpTransport;
  /** 注入当前毫秒时间戳（用于签名 URL 过期判断，不直接调 Date.now） */
  nowMs: () => number;
  /** 可选本地存储，用于持久化登录 Token 与游客 deviceId */
  tokenStore?: KeyValueStore;
}

export class GameServerClient {
  readonly apiBase: string;
  readonly gameId: string;
  private readonly transport: HttpTransport;
  private readonly nowMs: () => number;
  private readonly tokenStore?: KeyValueStore;
  private readonly tokenKey: string;
  private readonly deviceKey: string;

  private token: string | null = null;
  private player: PlayerIdentity | null = null;
  private bootstrapCache: BootstrapResponse | null = null;
  private entitlementsCache: EntitlementsResponse = { allUnlocked: false, chapters: [], products: [] };
  private readonly signedCache = new Map<string, { url: string; expiresAt: number }>();

  constructor(options: GameServerClientOptions) {
    this.apiBase = options.apiBase.replace(/\/+$/, '');
    this.gameId = options.gameId;
    this.transport = options.transport;
    this.nowMs = options.nowMs;
    if (options.tokenStore) this.tokenStore = options.tokenStore;
    this.tokenKey = `studio:${this.gameId}:auth_token`;
    this.deviceKey = `studio:${this.gameId}:device_id`;
  }

  private endpoint(path: string): string {
    return `${this.apiBase}/v1/games/${encodeURIComponent(this.gameId)}${path}`;
  }

  private async requestJson<T>(
    method: HttpRequest['method'],
    path: string,
    body?: unknown,
    auth = true,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && this.token) headers['authorization'] = `Bearer ${this.token}`;

    const res = await this.transport({
      method,
      url: this.endpoint(path),
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    let parsed: unknown = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : null;
    } catch {
      parsed = null;
    }

    if (res.status < 200 || res.status >= 300) {
      const errObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      const code = typeof errObj.code === 'string' ? errObj.code : `HTTP_${res.status}`;
      const message = typeof errObj.message === 'string' ? errObj.message : `游戏服务请求失败（HTTP ${res.status}）`;
      throw new GameServerError(res.status, code, message);
    }
    return parsed as T;
  }

  getToken(): string | null {
    return this.token;
  }

  getPlayer(): PlayerIdentity | null {
    return this.player;
  }

  getBootstrapCache(): BootstrapResponse | null {
    return this.bootstrapCache;
  }

  getEntitlementsCache(): EntitlementsResponse {
    return this.entitlementsCache;
  }

  async restoreAuth(): Promise<boolean> {
    if (!this.tokenStore) return false;
    const raw = await this.tokenStore.get(this.tokenKey);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw) as { token?: string; player?: PlayerIdentity };
      if (parsed.token) {
        this.token = parsed.token;
        this.player = parsed.player ?? null;
        return true;
      }
    } catch {
      // ignore corrupted token
    }
    return false;
  }

  async getOrCreateDeviceId(seedGenerator: () => number): Promise<string> {
    if (this.tokenStore) {
      const existing = await this.tokenStore.get(this.deviceKey);
      if (existing) return existing;
    }
    const id = `dev_${seedGenerator().toString(16)}_${this.nowMs().toString(36)}`;
    if (this.tokenStore) await this.tokenStore.set(this.deviceKey, id);
    return id;
  }

  async clearAuth(): Promise<void> {
    this.token = null;
    this.player = null;
    if (this.tokenStore) await this.tokenStore.remove(this.tokenKey);
  }

  async bootstrap(): Promise<BootstrapResponse> {
    const res = await this.requestJson<BootstrapResponse>('GET', '/bootstrap', undefined, false);
    this.bootstrapCache = res;
    return res;
  }

  async login(req: LoginRequest): Promise<LoginResponse> {
    const res = await this.requestJson<LoginResponse>('POST', '/auth/login', req, false);
    this.token = res.token;
    this.player = res.player;
    if (this.tokenStore) {
      await this.tokenStore.set(this.tokenKey, JSON.stringify({ token: res.token, player: res.player }));
    }
    return res;
  }

  async getStorage(slot: 'save' | 'profile'): Promise<string | null> {
    try {
      const res = await this.requestJson<{ value: string | null }>('GET', `/storage/${slot}`);
      return typeof res.value === 'string' ? res.value : null;
    } catch (e) {
      if (e instanceof GameServerError && e.status === 404) return null;
      throw e;
    }
  }

  async putStorage(slot: 'save' | 'profile', value: string, contentHash?: string): Promise<void> {
    await this.requestJson('PUT', `/storage/${slot}`, {
      value,
      ...(contentHash ? { contentHash } : {}),
    });
  }

  async deleteStorage(slot: 'save' | 'profile'): Promise<void> {
    await this.requestJson('DELETE', `/storage/${slot}`);
  }

  async getEntitlements(): Promise<EntitlementsResponse> {
    const res = await this.requestJson<EntitlementsResponse>('GET', '/entitlements');
    this.entitlementsCache = res;
    return res;
  }

  async createChapterOrder(chapterId: string, channel: string): Promise<CreateOrderResponse> {
    const res = await this.requestJson<CreateOrderResponse>('POST', '/orders', { chapterId, channel });
    if (res.entitlements) this.entitlementsCache = res.entitlements;
    return res;
  }

  /** 判断某章节是否已拥有游玩权益（未配置付费限制或全解锁或命中免费/已购列表即放行） */
  isChapterEntitled(chapterId: string, configFreeChapters?: readonly string[]): boolean {
    if (this.entitlementsCache.allUnlocked) return true;
    const free = this.bootstrapCache?.freeChapters ?? configFreeChapters;
    if (!free || free.length === 0) return true;
    return free.includes(chapterId) || this.entitlementsCache.chapters.includes(chapterId);
  }

  async signMedia(paths: readonly string[]): Promise<Record<string, string>> {
    const now = this.nowMs();
    const out: Record<string, string> = {};
    const toFetch: string[] = [];

    for (const raw of paths) {
      const clean = raw.replace(/^\/+/, '').replace(/^media\//, '');
      const cached = this.signedCache.get(clean);
      if (cached && cached.expiresAt > now + 10_000) {
        out[clean] = cached.url;
      } else if (clean) {
        toFetch.push(clean);
      }
    }

    if (toFetch.length > 0) {
      const res = await this.requestJson<{ urls: Record<string, string>; expiresIn?: number }>('POST', '/media/sign', {
        paths: toFetch,
      });
      const ttlMs = Math.max(30, res.expiresIn ?? 300) * 1000;
      for (const [k, url] of Object.entries(res.urls ?? {})) {
        const clean = k.replace(/^\/+/, '').replace(/^media\//, '');
        this.signedCache.set(clean, { url, expiresAt: now + ttlMs });
        out[clean] = url;
      }
    }
    return out;
  }

  getCachedSignedUrls(): Record<string, string> {
    const now = this.nowMs();
    const out: Record<string, string> = {};
    for (const [k, v] of this.signedCache.entries()) {
      if (v.expiresAt > now) out[k] = v.url;
    }
    return out;
  }

  async sendEvents(events: readonly TelemetryEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.requestJson('POST', '/telemetry/events', { events });
  }

  async getChoiceStats(choiceKey: string): Promise<ChoiceStatsResponse | null> {
    try {
      return await this.requestJson<ChoiceStatsResponse>(
        'GET',
        `/stats/choices?key=${encodeURIComponent(choiceKey)}`,
      );
    } catch {
      return null;
    }
  }
}

/**
 * 云存档优先 + 本地存储兜底的 KeyValueStore：
 * - 读取时优先拉云端（已登录），命中则同步回本地；云端无记录或离线时回退本地
 * - 写入时先写本地保证零丢档，再同步至云端（网络抖动不阻断游玩）
 */
export class RemoteSyncStore implements KeyValueStore {
  private readonly local: KeyValueStore;
  private readonly client: GameServerClient;
  private readonly contentHash?: string;

  constructor(local: KeyValueStore, client: GameServerClient, contentHash?: string) {
    this.local = local;
    this.client = client;
    if (contentHash) this.contentHash = contentHash;
  }

  private slotOf(key: string): 'save' | 'profile' | null {
    if (key.endsWith(':save')) return 'save';
    if (key.endsWith(':profile')) return 'profile';
    return null;
  }

  async get(key: string): Promise<string | null> {
    const slot = this.slotOf(key);
    if (slot && this.client.getToken()) {
      try {
        const remote = await this.client.getStorage(slot);
        if (remote !== null) {
          await this.local.set(key, remote);
          return remote;
        }
      } catch {
        // 离线或服务抖动时自动回退本地缓存
      }
    }
    return await this.local.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    await this.local.set(key, value);
    const slot = this.slotOf(key);
    if (slot && this.client.getToken()) {
      try {
        await this.client.putStorage(slot, value, this.contentHash);
      } catch {
        // 本地已落盘，云端同步失败不阻断游玩
      }
    }
  }

  async remove(key: string): Promise<void> {
    await this.local.remove(key);
    const slot = this.slotOf(key);
    if (slot && this.client.getToken()) {
      try {
        await this.client.deleteStorage(slot);
      } catch {
        // ignore
      }
    }
  }
}
