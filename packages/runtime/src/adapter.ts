/**
 * 平台适配接口：屏蔽浏览器、Tauri 桌面、小游戏等平台的存储与环境差异。
 * 本包不直接访问 localStorage / fs / Date / Math.random，全部由调用方通过适配器传入。
 */

export interface KeyValueStore {
  get(key: string): Promise<string | null> | string | null;
  set(key: string, value: string): Promise<void> | void;
  remove(key: string): Promise<void> | void;
}

export interface PlatformAdapter {
  /** 平台标识，如 web / desktop / wechat-game */
  name: string;
  store: KeyValueStore;
  /** 覆盖远程素材基地址（如服务器 config.js 中的 mediaBase） */
  remoteBase?: string;
  /** 随包素材的基地址，默认 './media' */
  bundledBase?: string;
  /** 当前 ISO 时间戳 */
  now(): string;
  /** 生成随机种子（正整数） */
  newSeed(): number;
}

/** 内存键值存储，用于测试与无持久化环境兜底 */
export class MemoryStore implements KeyValueStore {
  private readonly map = new Map<string, string>();
  get(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.map.set(key, value);
  }
  remove(key: string): void {
    this.map.delete(key);
  }
}
