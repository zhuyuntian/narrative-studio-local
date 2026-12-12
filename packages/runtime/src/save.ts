/**
 * 存档、跨周目永久档案与旧存档字段清洗（决策 #48）。
 */
import { asList, asRecord, asText, type Action, type Carry, type Project } from '@studio/kernel';

export interface PlayerSettings {
  sound: boolean;
  bgmVolume: number;
  /** 限时选择模式：normal 正常、relaxed 时间加倍、off 关闭限时（决策 #43） */
  timerMode: 'normal' | 'relaxed' | 'off';
}

export const DEFAULT_SETTINGS: PlayerSettings = {
  sound: true,
  bgmVolume: 0.6,
  timerMode: 'normal',
};

/** 从章开头走到某个选择节点的路径 */
export interface ReachPath {
  carry: Carry;
  actions: Action[];
}

/** 跨周目永久档案：版本更新后始终保留，仅清洗已删除的 ID */
export interface ProfileRecord {
  version: 1;
  unlockedChapters: string[];
  clearedChapters: string[];
  carries: Record<string, Carry>;
  reach: Record<string, Record<string, ReachPath>>;
  explored: {
    options: Record<string, number[]>;
    ends: string[];
  };
  settings: PlayerSettings;
}

/** 当前进行中周目的自动存档 */
export interface SaveRecord {
  version: 1;
  contentHash: string;
  seed: number;
  start?: { flow: string; carry?: Carry };
  actions: Action[];
  /** 最近一次进入章时的记录，用于在内容更新且重放失败时回退到本章开头 */
  lastChapter?: { chapter: string; carry: Carry };
  updatedAt: string;
}

export const emptyProfile = (): ProfileRecord => ({
  version: 1,
  unlockedChapters: [],
  clearedChapters: [],
  carries: {},
  reach: {},
  explored: { options: {}, ends: [] },
  settings: { ...DEFAULT_SETTINGS },
});

const parseSettings = (raw: unknown): PlayerSettings => {
  const r = asRecord(raw);
  const mode = asText(r.timerMode);
  const vol = typeof r.bgmVolume === 'number' && r.bgmVolume >= 0 && r.bgmVolume <= 1 ? r.bgmVolume : DEFAULT_SETTINGS.bgmVolume;
  return {
    sound: typeof r.sound === 'boolean' ? r.sound : DEFAULT_SETTINGS.sound,
    bgmVolume: vol,
    timerMode: mode === 'relaxed' || mode === 'off' ? mode : 'normal',
  };
};

export function parseProfile(raw: string | null): ProfileRecord {
  if (!raw) return emptyProfile();
  try {
    const r = asRecord(JSON.parse(raw));
    const ids = (v: unknown) => asList(v).map(asText).filter(Boolean);
    const explored = asRecord(r.explored);
    return {
      version: 1,
      unlockedChapters: ids(r.unlockedChapters),
      clearedChapters: ids(r.clearedChapters),
      carries: Object.fromEntries(Object.entries(asRecord(r.carries)).map(([k, v]) => [k, asRecord(v) as Carry])),
      reach: Object.fromEntries(
        Object.entries(asRecord(r.reach)).map(([ch, points]) => [
          ch,
          Object.fromEntries(
            Object.entries(asRecord(points)).map(([key, p]) => {
              const path = asRecord(p);
              return [key, { carry: asRecord(path.carry) as Carry, actions: asList(path.actions) as Action[] }];
            }),
          ),
        ]),
      ),
      explored: {
        options: Object.fromEntries(
          Object.entries(asRecord(explored.options)).map(([k, v]) => [
            k,
            asList(v).filter((x): x is number => typeof x === 'number'),
          ]),
        ),
        ends: ids(explored.ends),
      },
      settings: parseSettings(r.settings),
    };
  } catch {
    return emptyProfile();
  }
}

export function parseSave(raw: string | null): SaveRecord | null {
  if (!raw) return null;
  try {
    const r = asRecord(JSON.parse(raw));
    const contentHash = asText(r.contentHash);
    const seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? r.seed : null;
    if (!contentHash || seed === null) return null;
    const startRec = r.start ? asRecord(r.start) : null;
    const startFlow = startRec ? asText(startRec.flow) : '';
    const start = startFlow
      ? {
          flow: startFlow,
          ...(startRec?.carry ? { carry: asRecord(startRec.carry) as Carry } : {}),
        }
      : undefined;
    const lc = r.lastChapter ? asRecord(r.lastChapter) : null;
    const lcChapter = lc ? asText(lc.chapter) : '';
    const lastChapter = lcChapter ? { chapter: lcChapter, carry: asRecord(lc?.carry) as Carry } : undefined;
    return {
      version: 1,
      contentHash,
      seed,
      actions: asList(r.actions) as Action[],
      updatedAt: asText(r.updatedAt),
      ...(start ? { start } : {}),
      ...(lastChapter ? { lastChapter } : {}),
    };
  } catch {
    return null;
  }
}

/** 清洗进章记录：丢弃新版本中已不存在的变量与模块，防止重放失败（决策 #41、#48） */
export function sanitizeCarry(carry: Carry, project: Project): Carry {
  const vars: Record<string, number> = {};
  const rawVars = asRecord(carry.vars);
  for (const key of project.variables.keys()) {
    const val = rawVars[key];
    if (typeof val === 'number' && Number.isFinite(val)) vars[key] = val;
  }
  const activeModIds = new Set(project.modules.map((m) => m.id));
  const modules: Record<string, unknown> = {};
  const rawMods = asRecord(carry.modules);
  for (const [id, val] of Object.entries(rawMods)) {
    if (activeModIds.has(id)) modules[id] = val;
  }
  const visits: Record<string, { count: number; stamp: number }> = {};
  for (const [flowId, v] of Object.entries(asRecord(carry.visits))) {
    if (!project.flowById.has(flowId)) continue;
    const rec = asRecord(v);
    if (typeof rec.count === 'number' && typeof rec.stamp === 'number') {
      visits[flowId] = { count: rec.count, stamp: rec.stamp };
    }
  }
  return {
    ...(carry.rng ? { rng: carry.rng } : {}),
    vars,
    ...(carry.flags ? { flags: carry.flags } : {}),
    visits,
    modules,
  };
}

/** 清洗跨周目档案：过滤新版本已删除的章节 ID，并清洗各章进章记录 */
export function sanitizeProfile(profile: ProfileRecord, project: Project): ProfileRecord {
  const chapterIds = new Set((project.bundle.manifest.chapters ?? []).map((c) => c.id));
  const carries: Record<string, Carry> = {};
  for (const [id, carry] of Object.entries(profile.carries)) {
    if (chapterIds.has(id)) carries[id] = sanitizeCarry(carry, project);
  }
  const reach: ProfileRecord['reach'] = {};
  for (const [ch, points] of Object.entries(profile.reach)) {
    if (!chapterIds.has(ch)) continue;
    const cleaned: Record<string, ReachPath> = {};
    for (const [key, path] of Object.entries(points)) {
      cleaned[key] = { carry: sanitizeCarry(path.carry, project), actions: path.actions };
    }
    reach[ch] = cleaned;
  }
  return {
    ...profile,
    unlockedChapters: profile.unlockedChapters.filter((id) => chapterIds.has(id)),
    clearedChapters: profile.clearedChapters.filter((id) => chapterIds.has(id)),
    carries,
    reach,
  };
}
