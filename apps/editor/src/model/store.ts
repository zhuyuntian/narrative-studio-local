/**
 * 编辑器里的工程数据：按文档保存原始内容，记录撤销 / 重做，改动后自动保存。
 * 不依赖界面，也不直接发请求（由 Saver 负责），所以可以在测试里运行。
 */
import type { DocEntry, DocValues } from '@studio/project/files';

/** 一次改动：文档路径 → 新内容；undefined 表示删除这份文档 */
export type Edits = Record<string, unknown>;

export type DocStatus = 'idle' | 'saving' | 'conflict' | 'error';

export interface DocState {
  /** undefined：已删除（或等待删除） */
  value: unknown;
  /** 磁盘上的修订号；null 表示磁盘上没有这个文件 */
  revision: string | null;
  /** 最近一次读到或保存成功的内容（按引用比较判断有没有未保存的改动） */
  saved: unknown;
  /** 文件写坏了，编辑器不碰它 */
  broken: boolean;
  status: DocStatus;
  error?: string;
}

export interface StoreState {
  docs: Readonly<Record<string, DocState>>;
  /** 撤销 / 重做的操作名，没有时为 null */
  undo: string | null;
  redo: string | null;
}

export class ConflictError extends Error {}

export interface Saver {
  save(path: string, value: unknown, base: string | null, force: boolean): Promise<{ revision: string }>;
  remove(path: string, base: string | null, force: boolean): Promise<void>;
  /** 把从文档里拿掉的一部分存进回收站 */
  trash(path: string, value: unknown): Promise<void>;
}

interface HistoryEntry {
  label: string;
  before: Edits;
  after: Edits;
  coalesce?: string;
  time: number;
}

export interface StoreOptions {
  /** 最后一次改动后多久保存（毫秒） */
  delay?: number;
  now?: () => number;
}

const HISTORY_LIMIT = 300;
/** 同一处连续输入在这个间隔内合并成一步撤销 */
const COALESCE_MS = 1500;

export const isDirty = (d: DocState): boolean =>
  !d.broken && (d.value !== d.saved || d.status === 'conflict' || d.status === 'error');

export class ProjectStore {
  private state: StoreState;
  private cachedValues: { docs: StoreState['docs']; values: DocValues } | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly saver: Saver;
  private readonly delay: number;
  private readonly now: () => number;

  constructor(entries: Record<string, DocEntry>, saver: Saver, options: StoreOptions = {}) {
    this.saver = saver;
    this.delay = options.delay ?? 600;
    this.now = options.now ?? (() => Date.now());
    const docs: Record<string, DocState> = {};
    for (const [path, e] of Object.entries(entries)) {
      docs[path] = { value: e.value, saved: e.value, revision: e.revision, broken: !!e.broken, status: 'idle' };
    }
    this.state = { docs, undo: null, redo: null };
  }

  // ---------- 订阅（给 useSyncExternalStore 用） ----------

  getState = (): StoreState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private commit(docs: Record<string, DocState>): void {
    this.state = {
      docs,
      undo: this.undoStack[this.undoStack.length - 1]?.label ?? null,
      redo: this.redoStack[this.redoStack.length - 1]?.label ?? null,
    };
    for (const l of this.listeners) l();
  }

  /** 现有文档的内容（不含已删除和写坏的），引用在文档不变时保持不变 */
  values(): DocValues {
    const { docs } = this.state;
    if (this.cachedValues?.docs === docs) return this.cachedValues.values;
    const values: DocValues = {};
    for (const [path, d] of Object.entries(docs)) if (!d.broken && d.value !== undefined) values[path] = d.value;
    this.cachedValues = { docs, values };
    return values;
  }

  get(path: string): unknown {
    return this.state.docs[path]?.value;
  }

  isBroken(path: string): boolean {
    return !!this.state.docs[path]?.broken;
  }

  dirty(): boolean {
    return Object.values(this.state.docs).some(isDirty) || this.inflight.size > 0;
  }

  // ---------- 改动与撤销 ----------

  /**
   * 应用一次改动并记入撤销记录。coalesce 相同、且间隔很短的连续改动（如打字）合并成一步。
   * 写坏的文档不会被改动。
   */
  apply(label: string, edits: Edits, coalesce?: string): void {
    // together() 里：带上附加的改动，用 together 的说明，算作单独的一步
    const extra = this.extra;
    if (extra) {
      this.extra = null;
      this.record(extra.label, { ...extra.edits, ...edits });
      return;
    }
    this.record(label, edits, coalesce);
  }

  private record(label: string, edits: Edits, coalesce?: string): void {
    const docs = this.state.docs;
    const before: Edits = {};
    const after: Edits = {};
    for (const [path, value] of Object.entries(edits)) {
      if (docs[path]?.broken) continue;
      const current = docs[path]?.value;
      if (current === value) continue;
      before[path] = current;
      after[path] = value;
    }
    if (!Object.keys(after).length) return;
    const time = this.now();
    const top = this.undoStack[this.undoStack.length - 1];
    if (coalesce && top?.coalesce === coalesce && time - top.time < COALESCE_MS && !this.redoStack.length) {
      for (const [path, value] of Object.entries(before)) if (!(path in top.before)) top.before[path] = value;
      Object.assign(top.after, after);
      top.time = time;
    } else {
      this.undoStack.push({ label, before, after, time, ...(coalesce ? { coalesce } : {}) });
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.write(after);
  }

  private extra: { label: string; edits: Edits } | null = null;

  /**
   * fn 里的下一次改动带上 extra，合成一步撤销（如在剧情里新建占位素材：素材清单和节点一起改）。
   * fn 没有产生改动时单独应用 extra。
   */
  together(label: string, extra: Edits, fn: () => void): void {
    this.extra = { label, edits: extra };
    try {
      fn();
    } finally {
      const left = this.extra;
      this.extra = null;
      if (left) this.record(left.label, left.edits);
    }
  }

  undo(): void {
    const entry = this.undoStack.pop();
    if (!entry) return;
    this.redoStack.push({ ...entry, time: 0 });
    this.write(entry.before);
  }

  redo(): void {
    const entry = this.redoStack.pop();
    if (!entry) return;
    this.undoStack.push({ ...entry, time: 0 });
    this.write(entry.after);
  }

  private write(values: Edits): void {
    const docs = { ...this.state.docs };
    for (const [path, value] of Object.entries(values)) {
      const old = docs[path] ?? {
        value: undefined,
        saved: undefined,
        revision: null,
        broken: false,
        status: 'idle' as const,
      };
      docs[path] = { ...old, value };
      this.schedule(path);
    }
    this.commit(docs);
  }

  // ---------- 保存 ----------

  private schedule(path: string): void {
    clearTimeout(this.timers.get(path));
    this.timers.set(
      path,
      setTimeout(() => {
        this.timers.delete(path);
        void this.saveDoc(path, false);
      }, this.delay),
    );
  }

  private patch(path: string, change: Partial<DocState>): void {
    const old = this.state.docs[path];
    if (!old) return;
    const next: DocState = { ...old, ...change };
    if (change.status !== undefined && change.status !== 'conflict' && change.status !== 'error') delete next.error;
    const docs = { ...this.state.docs, [path]: next };
    // 已删除且磁盘上也没有了，就不再保留这一项
    if (next.value === undefined && next.saved === undefined && next.revision === null && next.status === 'idle')
      delete docs[path];
    this.commit(docs);
  }

  private async saveDoc(path: string, force: boolean): Promise<void> {
    const running = this.inflight.get(path);
    if (running) {
      await running;
      return this.saveDoc(path, force);
    }
    const d = this.state.docs[path];
    if (!d || d.broken) return;
    if (d.status === 'conflict' && !force) return;
    if (d.value === d.saved && d.status !== 'error' && !force) return;
    const task = this.send(path, d, force);
    this.inflight.set(path, task);
    try {
      await task;
    } finally {
      this.inflight.delete(path);
    }
    const after = this.state.docs[path];
    if (after && after.status === 'idle' && after.value !== after.saved && !this.timers.has(path)) this.schedule(path);
  }

  private async send(path: string, d: DocState, force: boolean): Promise<void> {
    const sending = d.value;
    this.patch(path, { status: 'saving' });
    try {
      if (sending === undefined) {
        if (d.revision !== null) await this.saver.remove(path, d.revision, force);
        this.patch(path, { status: 'idle', revision: null, saved: undefined });
      } else {
        const { revision } = await this.saver.save(path, sending, d.revision, force);
        this.patch(path, { status: 'idle', revision, saved: sending });
      }
    } catch (e) {
      const conflict = e instanceof ConflictError;
      this.patch(path, { status: conflict ? 'conflict' : 'error', error: (e as Error).message });
    }
  }

  /** 立即保存所有未保存的改动（冲突的文档除外） */
  async flush(): Promise<void> {
    for (const [path, timer] of this.timers) {
      clearTimeout(timer);
      this.timers.delete(path);
    }
    await Promise.all(Object.keys(this.state.docs).map((path) => this.saveDoc(path, false)));
  }

  /** 冲突时用编辑器里的内容覆盖磁盘 */
  overwrite(path: string): Promise<void> {
    return this.saveDoc(path, true);
  }

  /** 冲突时放弃编辑器里的内容，改用磁盘上的（entry 为 null 表示磁盘上已没有）。撤销记录随之清空 */
  adopt(path: string, entry: DocEntry | null): void {
    const docs = { ...this.state.docs };
    if (entry) {
      docs[path] = {
        value: entry.value,
        saved: entry.value,
        revision: entry.revision,
        broken: !!entry.broken,
        status: 'idle',
      };
    } else {
      delete docs[path];
    }
    clearTimeout(this.timers.get(path));
    this.timers.delete(path);
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.commit(docs);
  }

  trash(path: string, value: unknown): Promise<void> {
    return this.saver.trash(path, value);
  }
}
