/** 事件工程的章节地图（第 7 段，决策 #38、#46）：最早出现的天、先后关系的虚线、按天摆放 */
import type { DocValues } from '@studio/project/files';
import { describe, expect, it } from 'vitest';
import { calendarBoard } from '../apps/editor/src/model/board.ts';
import {
  dayRange,
  earliestDay,
  eventMap,
  flagsSet,
  layoutEvents,
  requirements,
} from '../apps/editor/src/model/event-map.ts';
import { scheduleOf } from '../apps/editor/src/model/events.ts';
import { namesOf } from '../apps/editor/src/model/names.ts';

const trig = (when: string, extra: Record<string, unknown> = {}) => ({
  pool: { trigger: { slots: ['evening'], when, ...extra }, repeat: 'once' },
});
const scene = (effects: unknown[] = []) => ({
  n1: { type: 'choice', options: [{ text: '好', effects, next: 'end' }] },
});

const values: DocValues = {
  'project.yaml': { format: 1, id: 'demo', name: '演示', modules: ['calendar', 'pool'] },
  'modules/calendar.yaml': {
    slots: ['morning', 'evening'],
    endDay: 10,
    plan: [{ events: 'main' }, { schedule: true }, { events: 'fallback' }],
    activities: [
      { id: 'draw', name: '陪林晚画画', follow: ['lin_draw'] },
      { id: 'idle', name: '发呆', follow: [] },
    ],
  },
  'modules/pool.yaml': {
    kinds: {
      story: { rank: 2, group: 'main' },
      daily: { rank: 1, group: 'fallback', label: '日常' },
    },
  },
  'flows/a.yaml': [
    {
      id: 'storm',
      kind: 'story',
      start: 'n1',
      ext: trig('true', { days: { from: 4, to: 4 } }),
      nodes: scene([{ flag: { name: 'd4_storm', value: 'lin' } }, { flag: { name: 'off', value: false } }]),
    },
    { id: 'fever', kind: 'story', start: 'n1', ext: trig("flag('d4_storm') == 'lin' && seen('fever') == 0"), nodes: scene() },
    { id: 'towel', kind: 'story', start: 'n1', ext: trig("day >= 5 && seen('fever') >= 1"), nodes: scene() },
    { id: 'maybe', kind: 'story', start: 'n1', ext: trig("day >= 6 || flag('d4_storm')"), nodes: scene() },
    { id: 'lin_draw', kind: 'story', start: 'n1', ext: trig('true'), nodes: scene() },
    { id: 'filler', kind: 'daily', start: 'n1', ext: trig('true'), nodes: scene() },
    { id: 'late_daily', kind: 'daily', start: 'n1', ext: trig('day >= 5'), nodes: scene() },
    { id: 'ending', kind: 'ending', start: 'n1', nodes: scene() },
  ],
};

describe('事件地图：最早出现的天', () => {
  it('读天数字段和条件里"并且"连起来的 day >= N，取大的；"或者"里的不算', () => {
    expect(earliestDay(4, 'true')).toBe(4);
    expect(earliestDay(undefined, 'day >= 5 && x')).toBe(5);
    expect(earliestDay(2, 'day >= 5')).toBe(5);
    expect(earliestDay(7, 'day >= 5')).toBe(7);
    expect(earliestDay(undefined, '3 <= day')).toBe(3);
    expect(earliestDay(undefined, 'day > 4')).toBe(5);
    expect(earliestDay(undefined, 'day == 9')).toBe(9);
    expect(earliestDay(undefined, 'day >= 6 || flag("x")')).toBeNull();
    expect(earliestDay(undefined, 'day <= 3')).toBeNull();
    expect(earliestDay(undefined, '写坏了 &&')).toBeNull();
  });
});

describe('事件地图：先后关系', () => {
  it('条件要求的开关和看过的剧情：只收"并且"里肯定的读法', () => {
    expect(requirements("seen('a') >= 1 && seen('b') > 0 && seen('c') == 0 && !seen('d')")).toEqual({
      flags: [],
      seen: ['a', 'b'],
    });
    expect(requirements("flag('x') == 'lin' && lin.flag('touched') && !su.flag('pushed') && flag('y') != false")).toEqual({
      flags: ['x', 'lin.touched', 'y'],
      seen: [],
    });
    expect(requirements("a > 1 || flag('z')")).toEqual({ flags: [], seen: [] });
    expect(requirements("!(flag('p') && flag('q'))")).toEqual({ flags: [], seen: [] });
  });

  it('剧情图里打开的开关：任何位置的 flag 效果，值为 false 的不算', () => {
    expect(flagsSet({ n1: { steps: [{ effect: { flag: { name: 'a', value: true } } }] }, n2: scene([{ flag: { name: 'b', value: false } }]) })).toEqual(['a']);
  });

  it('看过后、开关、活动后续；不连自己，"或者"里的开关不连', () => {
    const map = eventMap(values, scheduleOf(values, namesOf(values)));
    expect(map.relations).toEqual([
      { from: 'storm', to: 'fever', kind: 'flag', label: '开关 d4_storm' },
      { from: 'fever', to: 'towel', kind: 'seen', label: '看过后' },
      { from: 'draw', to: 'lin_draw', kind: 'follow', label: '活动后续' },
    ]);
    expect(map.activities).toEqual([{ id: 'draw', name: '陪林晚画画' }]);
    const day = Object.fromEntries(map.cards.map((c) => [c.id, c.day]));
    expect(day).toMatchObject({ storm: 4, fever: null, towel: 5, maybe: null, ending: null, late_daily: 5 });
    expect(map.cards.filter((c) => c.fallback).map((c) => c.id)).toEqual(['filler', 'late_daily']);
  });
});

describe('事件地图：按天摆放', () => {
  it('不限天数在最左，前面一列是日程活动；兜底和填充在所有普通剧情下面', () => {
    const map = eventMap(values, scheduleOf(values, namesOf(values)));
    const [frame] = layoutEvents(map, [{ chapterId: '', ids: map.cards.map((c) => c.id) }]);
    expect(frame?.columns).toEqual(['日程活动', '不限天数', '第 4 天', '第 5 天']);
    const at = Object.fromEntries((frame?.cards ?? []).map((c) => [c.id, [c.col, c.row]]));
    // 不限天数：fever、maybe、lin_draw、ending 依次往下；兜底 filler 在它们下面
    expect(at).toMatchObject({ fever: [1, 0], maybe: [1, 1], lin_draw: [1, 2], ending: [1, 3], storm: [2, 0], towel: [3, 0] });
    expect(at.filler).toEqual([1, 4]);
    expect(at.late_daily).toEqual([3, 4]);
    expect(frame?.activities).toEqual([{ id: 'draw', col: 0, row: 0 }]);
    expect(frame?.rows).toBe(5);
  });

  it('分了章：每章一个框，活动只画在它带出的事件所在的框里', () => {
    const map = eventMap(values, scheduleOf(values, namesOf(values)));
    const frames = layoutEvents(map, [
      { chapterId: 'act1', ids: ['storm', 'fever'] },
      { chapterId: 'act2', ids: ['lin_draw', 'towel'] },
    ]);
    expect(frames.map((f) => f.columns)).toEqual([
      ['不限天数', '第 4 天'],
      ['日程活动', '不限天数', '第 5 天'],
    ]);
    expect(frames[0]?.activities).toEqual([]);
    expect(frames[1]?.activities).toHaveLength(1);
  });
});

describe('日历看板', () => {
  it('天数范围：天数字段和条件里的上下限取交集', () => {
    expect(dayRange(2, 3, 'true')).toEqual({ from: 2, to: 3 });
    expect(dayRange(undefined, undefined, 'day >= 3 && day <= 8')).toEqual({ from: 3, to: 8 });
    expect(dayRange(5, undefined, 'day < 7')).toEqual({ from: 5, to: 6 });
    expect(dayRange(undefined, 9, 'day == 4')).toEqual({ from: 4, to: 4 });
    expect(dayRange(undefined, undefined, 'x || day > 2')).toEqual({ from: null, to: null });
  });

  it('横轴到日历的最后一天、纵轴是时段；固定剧情排前面，兜底分组只计数；没有触发的不上看板', () => {
    const board = calendarBoard(values, scheduleOf(values, namesOf(values)), namesOf(values));
    expect(board?.days).toHaveLength(10);
    expect(board?.slots.map((s) => s.id)).toEqual(['morning', 'evening']);
    const cell = (day: number, slot = 1) => board?.cells[slot]?.[day - 1];
    // 第 4 天傍晚：storm 固定（实色）排第一，其余条件剧情；filler 计入"日常"
    expect(cell(4)?.chips.map((c) => [c.id, c.fixed])).toEqual([
      ['storm', true],
      ['fever', false],
      ['maybe', false],
      ['lin_draw', false],
    ]);
    expect(cell(4)?.counts).toEqual([{ kind: 'daily', label: '日常', ids: ['filler'] }]);
    // towel 从第 5 天起；late_daily 也从第 5 天起计数；storm 只在第 4 天
    expect(cell(3)?.chips.map((c) => c.id)).not.toContain('towel');
    expect(cell(5)?.chips.map((c) => c.id)).toContain('towel');
    expect(cell(5)?.chips.map((c) => c.id)).not.toContain('storm');
    expect(cell(5)?.counts[0]?.ids).toEqual(['filler', 'late_daily']);
    // 早上没有任何事件的时段；结局场景没有触发，不在看板上
    expect(cell(4, 0)).toEqual({ chips: [], counts: [] });
    expect(board?.cells.flat().some((c) => c.chips.some((x) => x.id === 'ending'))).toBe(false);
  });

  it('没有启用日历的工程没有看板', () => {
    const plain = { ...values, 'project.yaml': { format: 1, id: 'p', name: 'p', modules: ['pool'] } };
    expect(calendarBoard(plain, scheduleOf(plain, namesOf(plain)), namesOf(plain))).toBeNull();
  });
});
