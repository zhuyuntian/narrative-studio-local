/**
 * 浏览器与 Tauri 桌面壳统一的平台适配器：
 * - 普通浏览器：localStorage 存档 + config.js 运行时素材/游戏服务配置
 * - Tauri v2 桌面客户端：通过 IPC 读写系统应用数据目录（AppData / Application Support），
 *   并支持全屏切换、退出游戏与 Steam 成就解锁；同时保留 localStorage 兜底。
 */
import type { GameServerConfig, HttpTransport, KeyValueStore, PlatformAdapter } from '@studio/runtime';

export interface StudioRuntimeConfig extends GameServerConfig {
  mediaBase?: string;
  bundledBase?: string;
  bundleUrl?: string;
}

interface TauriInternals {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

declare global {
  interface Window {
    STUDIO_CONFIG?: StudioRuntimeConfig;
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export interface DesktopCapabilities {
  isDesktop: boolean;
  toggleFullscreen(): Promise<void>;
  quit(): Promise<void>;
  unlockAchievement(apiName: string): Promise<void>;
}

function getTauri(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const internals = window.__TAURI_INTERNALS__;
  return internals && typeof internals.invoke === 'function' ? internals : null;
}

class LocalStorageStore implements KeyValueStore {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // 存储配额不足或隐私模式时忽略，避免阻断游玩
    }
  }
  remove(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

class TauriDiskStore implements KeyValueStore {
  private readonly tauri: TauriInternals;
  private readonly fallback = new LocalStorageStore();

  constructor(tauri: TauriInternals) {
    this.tauri = tauri;
  }

  async get(key: string): Promise<string | null> {
    try {
      const val = await this.tauri.invoke<string | null>('studio_store_get', { key });
      if (typeof val === 'string') return val;
      return this.fallback.get(key);
    } catch {
      return this.fallback.get(key);
    }
  }

  async set(key: string, value: string): Promise<void> {
    this.fallback.set(key, value);
    try {
      await this.tauri.invoke('studio_store_set', { key, value });
    } catch {
      // fallback 已写入
    }
  }

  async remove(key: string): Promise<void> {
    this.fallback.remove(key);
    try {
      await this.tauri.invoke('studio_store_remove', { key });
    } catch {
      // ignore
    }
  }
}

export function createFetchTransport(): HttpTransport {
  return async (req) => {
    const res = await fetch(req.url, {
      method: req.method,
      ...(req.headers ? { headers: req.headers } : {}),
      ...(req.body !== undefined ? { body: req.body } : {}),
    });
    const body = await res.text();
    return { status: res.status, body };
  };
}

export function createWebAdapter(options?: { store?: KeyValueStore; remoteBase?: string }): PlatformAdapter {
  const cfg = window.STUDIO_CONFIG;
  const tauri = getTauri();
  const baseStore = tauri ? new TauriDiskStore(tauri) : new LocalStorageStore();
  const remoteBase = options?.remoteBase ?? cfg?.mediaBase;
  return {
    name: tauri ? 'desktop-tauri' : 'web',
    store: options?.store ?? baseStore,
    ...(remoteBase ? { remoteBase } : {}),
    ...(cfg?.bundledBase ? { bundledBase: cfg.bundledBase } : {}),
    now: () => new Date().toISOString(),
    newSeed: () => {
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const arr = new Uint32Array(1);
        crypto.getRandomValues(arr);
        return (arr[0] ?? 1) || 1;
      }
      return Math.floor(Date.now() % 2147483647) || 1;
    },
  };
}

export function getDesktopCapabilities(): DesktopCapabilities {
  const tauri = getTauri();
  if (!tauri) {
    return {
      isDesktop: false,
      toggleFullscreen: async () => {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.().catch(() => undefined);
        else await document.exitFullscreen?.().catch(() => undefined);
      },
      quit: async () => undefined,
      unlockAchievement: async () => undefined,
    };
  }
  return {
    isDesktop: true,
    toggleFullscreen: async () => {
      await tauri.invoke('studio_toggle_fullscreen').catch(() => undefined);
    },
    quit: async () => {
      await tauri.invoke('studio_quit').catch(() => undefined);
    },
    unlockAchievement: async (apiName: string) => {
      await tauri.invoke('studio_steam_unlock_achievement', { apiName }).catch(() => undefined);
    },
  };
}
