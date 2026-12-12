import { describe, expect, it } from 'vitest';
import { parseExpr } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import {
  conditionText,
  parseCondition,
  printExpr,
  serializeCondition,
  type Group,
} from '../apps/editor/src/model/condition.ts';
import { eventHints, eventInfo, eventSummary, planText, scheduleOf } from '../apps/editor/src/model/events.ts';
import { namesOf } from '../apps/editor/src/model/names.ts';

const values: DocValues = {
  'project.yaml': {
    format: 1,
    id: 'demo',
    name: '演示',
    modules: ['stats', 'relations', 'exclusive', 'calendar', 'pool'],
    variables: { 'player.energy': { min: 0, max: 100, initial: 100, label: '精力' } },
  },
  'modules/stats.yaml': { character: { trust: { min: 0, max: 100, label: '信任' }, affection: { min: 0, max: 100 } } },
  'modules/relations.yaml': {
    stages: ['friend', 'girlfriend', 'ex'],
    stageNames: { friend: '朋友', girlfriend: '女朋友' },
  },
  'modules/exclusive.yaml': { stage: 'girlfriend', variable: 'girlfriend' },
  'modules/calendar.yaml': {
    slots: ['morning', 'evening'],
    slotNames: { evening: '傍晚' },
    endDay: 10,
    plan: [{ events: 'main' }, { schedule: true }, { events: 'fallback' }],
    activities: [{ id: 'draw', name: '陪林晚画画', slots: ['morning'], follow: ['lin_draw'] }],
  },
  'modules/pool.yaml': {
    kinds: {
      story: { rank: 2, group: 'main', label: '主线' },
      relationship: { rank: 1, group: 'main', label: '关系' },
      daily: { rank: 1, group: 'fallback', label: '日常' },
    },
  },
  'characters/lin.yaml': { id: 'lin', name: '林晚' },
  'flows/all.yaml': [
    { id: 'd1', kind: 'story', ext: { pool: { trigger: { slots: ['evening'], days: { from: 1, to: 1 } } } } },
    {
      id: 'jealous',
      title: '吃醋',
      kind: 'relationship',
      owner: 'lin',
      ext: {
        pool: { trigger: { slots: ['evening'], when: "day >= 6 && lin.trust >= 30 && seen('jealous') == 0" } },
      },
    },
    { id: 'chat', kind: 'daily', ext: { pool: { trigger: { slots: ['morning'] }, repeat: 'always' } } },
    { id: 'lin_draw', kind: 'daily', ext: { pool: { trigger: { slots: ['morning'] } } } },
    { id: 'jump_only', kind: 'story' },
  ],
};
const names = namesOf(values);
const flows = values['flows/all.yaml'] as Record<string, unknown>[];

describe('句子式条件', () => {
  const roundTrip = (src: string) => serializeCondition(parseCondition(src, names) as Group, names);

  it('常见写法拆成句子再拼回去，表达式不变', () => {
    for (const src of [
      "girlfriend != 'none' && day >= 9",
      "lin.stage == 'friend' || lin.stage == 'ex'",
      "day >= 8 && (lin.trust < 65 || flag('allow')) && seen('d1') == 0",
      "flag('d4_storm') == 'lin' && !lin.flag('pushed_away')",
      'player.energy >= 20',
      'trust >= 30',
    ]) {
      expect(roundTrip(src)).toBe(printExpr(parseExpr(src)));
    }
  });
  it('拆出句子行与一层分组；拼不成句子的保留原样', () => {
    const g = parseCondition("day >= 8 && (lin.trust < 65 || flag('allow')) && chance(30)", names) as Group;
    expect(g.all).toBe(true);
    expect(g.items.map((i) => ('items' in i ? 'group' : i.t))).toEqual(['day', 'group', 'raw']);
  });
  it('翻译成中文句子，用工程里填的显示名', () => {
    expect(conditionText("girlfriend == 'none' && day >= 6 && lin.trust >= 30", names)).toBe(
      '没有女朋友，并且从第 6 天起，并且林晚的信任达到 30',
    );
    expect(conditionText("lin.stage != 'ex' || seen('jealous') >= 1", names)).toBe(
      '林晚不在「ex」阶段，或者看过《吃醋》',
    );
    expect(conditionText('affection >= 10', names, 'lin')).toBe('林晚的affection达到 10');
    expect(conditionText('', names)).toBe('总是');
    expect(conditionText('day >=', names)).toBeNull();
  });
  it('写法有错时不拆（交给"高级"），空条件是没有条件', () => {
    expect(parseCondition('lin.trust >=', names)).toBeNull();
    expect(parseCondition('true', names)).toEqual({ all: true, items: [] });
    expect(serializeCondition({ all: true, items: [] }, names)).toBe('');
  });
});

describe('事件的触发方式与说明', () => {
  const schedule = scheduleOf(values, names);
  const info = (id: string) => eventInfo(flows.find((f) => f.id === id) as Record<string, unknown>, id, schedule);

  it('按日历安排和分类推断方式', () => {
    expect(info('d1').mode).toBe('fixed');
    expect(info('jealous').mode).toBe('conditional');
    expect(info('chat').mode).toBe('fallback');
    expect(info('lin_draw').mode).toBe('follow');
    expect(info('jump_only').mode).toBe('manual');
    expect(info('jealous').tier).toEqual({ at: 2, of: 2 });
  });
  it('生成一句完整说明', () => {
    expect(eventSummary(info('d1'), names)).toBe('第 1 天的傍晚必定发生（主线）。');
    expect(eventSummary(info('jealous'), names, 'lin')).toBe(
      '每天的傍晚，从第 6 天起，并且林晚的信任达到 30，并且没看过《吃醋》时出现，只出现一次；同一时段有优先级更高的剧情时让给它。',
    );
    expect(eventSummary(info('lin_draw'), names)).toBe(
      '玩家做「陪林晚画画」后可能接着播，只出现一次；也会在每天的morning自己出现。',
    );
    expect(planText(schedule)).toContain('从 「主线」 > 「关系」 里挑一个能出现的事件；没有的话，让玩家安排日程');
  });
  it('内容提示：只出现一次又写了没看过自己；天数写在条件里', () => {
    expect(eventHints(values, names).map((h) => h.flowId)).toEqual(['jealous', 'jealous']);
  });
});
