/**
 * 微信小游戏（wx）与抖音小游戏（tt）统一宿主接口封装。
 */
import type { HttpTransport, KeyValueStore, PlatformAdapter } from '@studio/runtime';

export interface MiniGameImage {
  src: string;
  width: number;
  height: number;
  onload: (() => void) | null;
  onerror: ((err: unknown) => void) | null;
}

export interface MiniGameCanvas {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
}

export interface MiniGameAudio {
  src: string;
  loop: boolean;
  volume: number;
  play(): void;
  pause(): void;
  stop(): void;
  destroy(): void;
}

export interface MiniGameVideo {
  play(): Promise<void> | void;
  pause(): void;
  destroy(): void;
  onTimeUpdate?(cb: (res: { position: number; duration: number }) => void): void;
  onEnded?(cb: () => void): void;
  onError?(cb: (err: unknown) => void): void;
}

export interface MiniGameTouchEvent {
  changedTouches?: { clientX: number; clientY: number }[];
  touches?: { clientX: number; clientY: number }[];
}

export interface MiniGameHost {
  getSystemInfoSync(): { windowWidth: number; windowHeight: number; pixelRatio?: number };
  createCanvas(): MiniGameCanvas;
  createImage(): MiniGameImage;
  createInnerAudioContext(): MiniGameAudio;
  createVideo?(opts: {
    x: number;
    y: number;
    width: number;
    height: number;
    src: string;
    autoplay?: boolean;
    loop?: boolean;
    muted?: boolean;
    controls?: boolean;
    obeyMuteSwitch?: boolean;
    objectFit?: 'contain' | 'cover' | 'fill';
  }): MiniGameVideo;
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, value: string): void;
  removeStorageSync(key: string): void;
  onTouchEnd(cb: (e: MiniGameTouchEvent) => void): void;
  onShow?(cb: () => void): void;
  onHide?(cb: () => void): void;
  request?(opts: {
    url: string;
    method?: string;
    header?: Record<string, string>;
    data?: string;
    dataType?: string;
    success?(res: { statusCode: number; data: unknown }): void;
    fail?(err: unknown): void;
  }): void;
  login?(opts: { success?(res: { code?: string }): void; fail?(err: unknown): void }): void;
}

export function detectMiniGameHost(preferred?: 'wechat' | 'douyin'): {
  platform: 'wechat-game' | 'douyin-game';
  host: MiniGameHost;
} {
  const g = globalThis as unknown as { wx?: MiniGameHost; tt?: MiniGameHost };
  if (preferred === 'douyin' && g.tt) return { platform: 'douyin-game', host: g.tt };
  if (preferred === 'wechat' && g.wx) return { platform: 'wechat-game', host: g.wx };
  if (g.tt) return { platform: 'douyin-game', host: g.tt };
  if (g.wx) return { platform: 'wechat-game', host: g.wx };
  throw new Error('未检测到微信（wx）或抖音（tt）小游戏运行环境');
}

class MiniGameStore implements KeyValueStore {
  private readonly host: MiniGameHost;
  constructor(host: MiniGameHost) {
    this.host = host;
  }
  get(key: string): string | null {
    try {
      const val = this.host.getStorageSync(key);
      return typeof val === 'string' && val.length > 0 ? val : null;
    } catch {
      return null;
    }
  }
  set(key: string, value: string): void {
    try {
      this.host.setStorageSync(key, value);
    } catch {
      // 存储配额不足时忽略，避免中断游玩
    }
  }
  remove(key: string): void {
    try {
      this.host.removeStorageSync(key);
    } catch {
      // ignore
    }
  }
}

export function createMiniGameTransport(host: MiniGameHost): HttpTransport {
  return (req) =>
    new Promise((resolve, reject) => {
      if (!host.request) {
        reject(new Error('当前小游戏宿主不支持 request 接口'));
        return;
      }
      host.request({
        url: req.url,
        method: req.method,
        ...(req.headers ? { header: req.headers } : {}),
        ...(req.body !== undefined ? { data: req.body } : {}),
        dataType: 'text',
        success: (res) => {
          const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
          resolve({ status: res.statusCode, body });
        },
        fail: (err) => reject(err instanceof Error ? err : new Error(String(err))),
      });
    });
}

export function createMiniGameAdapter(
  platform: 'wechat-game' | 'douyin-game',
  host: MiniGameHost,
  options?: { mediaBase?: string; store?: KeyValueStore },
): PlatformAdapter {
  return {
    name: platform,
    store: options?.store ?? new MiniGameStore(host),
    bundledBase: 'media',
    ...(options?.mediaBase ? { remoteBase: options.mediaBase } : {}),
    now: () => new Date().toISOString(),
    newSeed: () => Math.floor(Date.now() % 2147483647) || 1,
  };
}
