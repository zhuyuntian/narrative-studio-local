/**
 * word_one 内容 → 工程格式。游戏特有的规则在这里变成模块配置。
 */
import type { ProjectFiles } from '@studio/project';
import {
  RELATION_STAGES,
  type Activity,
  type Asset,
  type Effect,
  type GameConfig,
  type GameEvent,
  type GameNode,
  type Heroine,
  type Step,
} from './source-schema.ts';

export interface SourceFiles {
  game: GameConfig;
  heroines: { file: string; value: Heroine }[];
  events: { file: string; values: GameEvent[] }[];
  activities: Activity[];
  assets: Asset[];
}

export interface ProjectIdentity {
  id: string;
  name: string;
}

export interface ConvertResult {
  files: ProjectFiles;
  /** 源里有、但工程格式用不上而丢弃的内容 */
  notes: string[];
}

const effect = (e: Effect): Record<string, unknown> => {
  if (e.stage) return { stage: { character: e.stage.heroine, to: e.stage.to } };
  if (e.breakup) return { breakup: { character: e.breakup.heroine } };
  return { ...e };
};

const step = (s: Step): Record<string, unknown> => (s.effect ? { effect: effect(s.effect) } : { ...s });

function node(n: GameNode): Record<string, unknown> {
  switch (n.type) {
    case 'scene':
      return { ...n, steps: n.steps.map(step) };
    case 'choice':
      return {
        ...n,
        options: n.options.map((o) => ({ ...o, ...(o.effects ? { effects: o.effects.map(effect) } : {}) })),
      };
    case 'effect':
      return { ...n, effects: n.effects.map(effect) };
    case 'confess':
      return { type: n.type, character: n.heroine, success: n.success, fail: n.fail };
    case 'end':
      return { ...n, ...(n.steps ? { steps: n.steps.map(step) } : {}) };
    case 'branch':
    case 'schedule':
      return { ...n };
  }
}

function character(h: Heroine): Record<string, unknown> {
  const att = h.attitudeWhenOtherIsGirlfriend;
  return {
    id: h.id,
    name: h.name,
    ...(h.profile !== undefined ? { profile: h.profile } : {}),
    ...(h.portraits ? { portraits: h.portraits } : {}),
    ext: {
      stats: {
        initial: { affection: h.initial.affection, trust: h.initial.trust, mood: h.initial.mood },
        traits: h.initial.traits,
      },
      relations: { initial: h.initial.stage, thresholds: h.stageThresholds },
      ...(att
        ? {
            exclusive: {
              caps: att.affectionCap !== undefined ? { affection: att.affectionCap } : {},
              eachPeriod: att.moodDaily ? { mood: att.moodDaily } : {},
              ...(att.dialogueTag !== undefined ? { tag: att.dialogueTag } : {}),
            },
          }
        : {}),
      endings: h.endings,
    },
  };
}

function flow(e: GameEvent, notes: string[]): Record<string, unknown> {
  const isScene = e.tier === 'ending';
  if (!isScene && e.ending) notes.push(`事件 ${e.id}：只有结局场景使用 ending 字段，已丢弃 ending: ${e.ending}`);
  return {
    id: e.id,
    owner: e.heroine,
    kind: e.tier,
    status: e.status,
    ...(e.title !== undefined ? { title: e.title } : {}),
    start: e.start,
    nodes: Object.fromEntries(Object.entries(e.nodes).map(([id, n]) => [id, node(n)])),
    ext: isScene
      ? { endings: { scene: e.ending } }
      : { pool: { ...(e.trigger ? { trigger: e.trigger } : {}), repeat: e.repeat, weight: e.weight } },
  };
}

/** 显示名：取自 word_one 游戏界面（apps/web/src/labels.ts）的叫法；那边没有的按字面补 */
const SLOT_NAMES: Record<string, string> = {
  morning: '早上',
  noon: '中午',
  afternoon: '下午',
  evening: '傍晚',
  night: '夜晚',
};
const STAGE_NAMES: Record<string, string> = {
  stranger: '陌生人',
  acquaintance: '认识',
  friend: '朋友',
  crush: '暧昧',
  girlfriend: '女朋友',
  ex: '前任',
};
const STAT_NAMES: Record<string, string> = { affection: '好感', trust: '信任', mood: '心情' };
const PLAYER_NAMES: Record<string, string> = { energy: '精力', charm: '魅力', money: '金钱' };
const named = <T extends object>(value: T, label: string | undefined): T => (label ? { ...value, label } : value);
const namesFor = (ids: readonly string[], table: Record<string, string>) =>
  Object.fromEntries(ids.filter((id) => table[id]).map((id) => [id, table[id] ?? id]));

export function convert(src: SourceFiles, identity: ProjectIdentity): ConvertResult {
  const notes: string[] = [];
  const g = src.game;
  const { dailyDecayTo, ...mood } = g.stats.mood;

  const variables: Record<string, { min: number; max: number; initial: number; label?: string }> = {
    'player.energy': named(
      { min: g.player.energy.min, max: g.player.energy.max, initial: g.player.energy.start },
      PLAYER_NAMES.energy,
    ),
  };
  for (const [name, s] of Object.entries(g.player.stats)) {
    variables[`player.${name}`] = named({ min: s.min, max: s.max, initial: s.start }, PLAYER_NAMES[name]);
  }

  const files: ProjectFiles = {
    manifest: {
      format: 1,
      id: identity.id,
      name: identity.name,
      version: g.version,
      modules: ['stats', 'relations', 'exclusive', 'calendar', 'pool', 'endings'],
      variables,
      // 网页客户端是 9:16 竖屏（视频 480×854）
      screen: { width: 1080, height: 1920 },
    },
    configs: {
      stats: {
        character: {
          affection: named(g.stats.affection, STAT_NAMES.affection),
          trust: named(g.stats.trust, STAT_NAMES.trust),
          mood: named(mood, STAT_NAMES.mood),
        },
        traits: g.traitAxes,
        focus: ['affection', 'trust'],
      },
      relations: { stages: [...RELATION_STAGES], stageNames: namesFor(RELATION_STAGES, STAGE_NAMES) },
      exclusive: { stage: 'girlfriend', formerStage: 'ex', variable: 'girlfriend', attitudeField: 'attitudeTag' },
      calendar: {
        slots: g.calendar.slots,
        slotNames: namesFor(g.calendar.slots, SLOT_NAMES),
        endDay: g.calendar.endDay,
        energy: 'player.energy',
        plan: [{ events: 'main' }, { schedule: true }, { events: 'fallback' }],
        nightly: {
          restore: [{ variable: 'player.energy', add: g.player.energy.dailyRestore }],
          settle: dailyDecayTo !== undefined ? [{ characterVariable: 'mood', toward: dailyDecayTo }] : [],
        },
        companionWhen: "stage != 'stranger'",
        activities: src.activities.map((a) => ({
          id: a.id,
          name: a.name,
          slots: a.slots,
          ...(a.companion !== undefined ? { companion: a.companion } : {}),
          ...(a.available !== undefined ? { available: a.available } : {}),
          cost: a.cost.energy,
          effects: a.effects.map(effect),
          follow: a.followEvents,
        })),
      },
      pool: {
        kinds: {
          story: { rank: 4, group: 'main', label: '主线' },
          relationship: { rank: 3, group: 'main', label: '关系' },
          daily: { rank: 2, group: 'fallback', label: '日常' },
          filler: { rank: 1, group: 'fallback', label: '填充' },
        },
      },
      endings: {
        epilogues: g.finale.epilogues,
        order: [
          { field: 'stage', ranking: ['girlfriend', 'crush', 'ex', 'friend', 'acquaintance', 'stranger'] },
          { field: 'affection', direction: 'desc' },
        ],
      },
    },
    characters: src.heroines.map((h) => ({ file: h.file, value: character(h.value) })),
    flows: src.events.map((f) => ({ file: f.file, values: f.values.map((e) => flow(e, notes)) })),
    assets: src.assets.map(({ heroine, ...a }) => ({
      ...a,
      name: (a.file.split('/').pop() ?? '').replace(/\.[^.]*$/, '') || a.id,
      ...(heroine !== undefined ? { character: heroine } : {}),
    })),
  };
  return { files, notes };
}
