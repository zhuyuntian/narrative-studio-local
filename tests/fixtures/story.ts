/**
 * 测试用小故事，按 word_one 的内容格式写（经导入器转成工程）。两位角色 a / b，三个时段。
 * 刻意用上真实内容里没有的写法：chance()、日程节点、天数上限、告白失败、分手、锁定结局等。
 * 与任何具体游戏无关。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Raw = Record<string, any>;

const character = (id: string, name: string) => ({
  id,
  name,
  initial: { affection: 10, trust: 5, mood: 21, stage: 'acquaintance', traits: { extrovert: 10 } },
  stageThresholds: {
    friend: 'affection >= 20',
    crush: 'affection >= 40',
    girlfriend: 'affection >= 60 && trust >= 30',
  },
  portraits: { default: 'p_a', map: { casual: { neutral: 'p_a', smile: 'p_a' } } },
  attitudeWhenOtherIsGirlfriend: { moodDaily: -5, affectionCap: 50, dialogueTag: 'distant' },
  endings: [
    { id: `${id}_good`, title: `${name}·在一起`, when: `girlfriend == '${id}' && trust >= 40` },
    { id: `${id}_lucky`, title: `${name}·侥幸`, when: `chance(30) && affection >= 30` },
    { id: `${id}_crush`, title: `${name}·暧昧`, when: `${id}.stage == 'crush' || ${id}.flag('pushed')` },
    { id: `${id}_miss`, title: `${name}·错过` },
  ],
});

const endingScene = (ending: string, who: string) => ({
  id: `scene_${ending}`,
  heroine: who,
  tier: 'ending',
  ending,
  start: 'n1',
  nodes: { n1: { type: 'scene', steps: [{ bgm: 'stop' }, { narration: `结局 ${ending}` }], next: 'end' } },
});

const confess = (id: string) => ({
  id: `confess_${id}`,
  heroine: id,
  tier: 'relationship',
  trigger: { slots: ['evening'], when: `affection >= 45 && girlfriend != '${id}'` },
  repeat: { cooldownDays: 1, max: 3 },
  weight: 2,
  start: 'ask',
  nodes: {
    ask: {
      type: 'choice',
      options: [
        { text: '告白', next: 'try' },
        {
          text: '算了',
          effects: [{ flag: { name: `${id}.pushed`, value: true } }, { add: { target: `${id}.mood`, value: -7 } }],
          next: 'end',
        },
      ],
    },
    try: { type: 'confess', heroine: id, success: 'ok', fail: 'no' },
    ok: { type: 'scene', steps: [{ line: { who: id, text: '好。', face: 'smile' } }], next: 'later' },
    later: { type: 'branch', cases: [{ when: 'chance(25)', next: 'leave' }], else: 'end' },
    leave: { type: 'effect', effects: [{ breakup: { heroine: id } }, { flag: { name: 'broke_up', value: 1 } }], next: 'end' },
    no: { type: 'scene', steps: [{ narration: '没有结果。' }, { effect: { breakup: { heroine: id } } }], next: 'end' },
  },
});

export const story: Raw = {
  game: {
    version: 'story-1',
    calendar: { slots: ['morning', 'evening', 'night'], endDay: null },
    player: {
      energy: { min: 0, max: 100, start: 100, dailyRestore: 100 },
      stats: { charm: { min: 0, max: 10, start: 0 } },
    },
    stats: { affection: { min: 0, max: 100 }, trust: { min: 0, max: 100 }, mood: { min: -50, max: 50, dailyDecayTo: 3 } },
    traitAxes: [{ id: 'extrovert', low: '内向', high: '外向' }],
    finale: {
      epilogues: [
        { id: 'common_alone', title: '独自一人', when: "girlfriend == 'none' && flag('ran_away')" },
        { id: 'common_rain', title: '下雨', when: 'chance(20)' },
      ],
    },
  },
  heroines: [character('a', '阿遥'), character('b', '贝贝')],
  events: [
    {
      id: 'intro',
      heroine: 'common',
      tier: 'story',
      trigger: { slots: ['morning'], days: { from: 1, to: 1 } },
      start: 'n1',
      nodes: {
        n1: {
          type: 'scene',
          steps: [
            { bg: 'bg_room' },
            { bgm: 'm_theme' },
            { video: { id: 'v_intro', skippable: false, caption: { who: 'a', text: '早。' } } },
            { image: 'bg_room' },
            { wait: 1 },
            { line: { who: '房东', text: '你好。' } },
            { effect: { set: { target: 'a.trait.extrovert', value: 150 } } },
          ],
          next: 'pick',
        },
        pick: {
          type: 'choice',
          prompt: '先跟谁打招呼？',
          idleVideo: 'v_intro',
          options: [
            { text: '阿遥', effects: [{ add: { target: 'a.affection', value: 25 } }, { add: { target: 'a.trust', value: 25 } }], next: 'end' },
            { text: '贝贝', effects: [{ add: { target: 'b.affection', value: 25 } }, { stage: { heroine: 'b', to: 'crush' } }], next: 'plan' },
            { text: '（需要魅力）', when: 'player.charm >= 5', next: 'end' },
          ],
        },
        plan: { type: 'schedule', next: 'after' },
        after: { type: 'scene', steps: [{ narration: '忙完了。' }], next: 'end' },
      },
    },
    confess('a'),
    confess('b'),
    {
      id: 'ghost_choice',
      heroine: 'common',
      tier: 'story',
      trigger: { slots: ['morning'], days: { from: 3 }, when: 'chance(15)' },
      repeat: 'always',
      start: 'c',
      nodes: { c: { type: 'choice', options: [{ text: '永远看不到', when: 'day > 9999', next: 'end' }] } },
    },
    {
      id: 'warm_up',
      heroine: 'a',
      tier: 'story',
      trigger: { slots: ['morning'], days: { from: 2 }, when: "affection >= 30 && trait.extrovert > 50 && a.stage != 'ex'" },
      repeat: { cooldownDays: 2 },
      start: 'n1',
      nodes: {
        n1: {
          type: 'scene',
          steps: [{ effect: { stage: { heroine: 'a', to: 'friend' } } }, { video: 'v_intro' }],
          next: 'n2',
        },
        n2: { type: 'effect', effects: [{ add: { target: 'player.charm', value: 3 } }, { add: { target: 'b.mood', value: -60 } }], next: 'end' },
      },
    },
    {
      id: 'runaway',
      heroine: 'common',
      tier: 'story',
      trigger: { slots: ['evening'], days: { from: 5 }, when: "girlfriend == 'none' && chance(35)" },
      start: 'n1',
      nodes: {
        n1: { type: 'effect', effects: [{ flag: { name: 'ran_away', value: true } }], next: 'bye' },
        bye: { type: 'end', ending: 'common_alone', steps: [{ narration: '你走了。' }, { narration: '很远。' }] },
      },
    },
    {
      id: 'b_locked',
      heroine: 'b',
      tier: 'story',
      trigger: { slots: ['evening'], days: { from: 6 }, when: "b.attitudeTag == 'distant' && chance(50)" },
      start: 'n1',
      nodes: { n1: { type: 'end', ending: 'b_crush' } },
    },
    {
      id: 'finale',
      heroine: 'a',
      tier: 'story',
      trigger: { slots: ['evening'], when: 'day >= 9' },
      start: 'n_end',
      nodes: { n_end: { type: 'end', steps: [{ narration: '夏天结束了。' }] } },
    },
    {
      id: 'night_filler',
      heroine: 'common',
      tier: 'filler',
      trigger: { slots: ['night'] },
      repeat: 'always',
      start: 'n1',
      nodes: { n1: { type: 'scene', steps: [{ narration: '夜深了。' }], next: 'end' } },
    },
    {
      id: 'night_extra',
      heroine: 'common',
      tier: 'filler',
      trigger: { slots: ['night'] },
      repeat: 'always',
      weight: 3,
      start: 'n1',
      nodes: { n1: { type: 'scene', steps: [{ narration: '起风了。' }], next: 'end' } },
    },
    {
      id: 'night_daily',
      heroine: 'b',
      tier: 'daily',
      trigger: { slots: ['night'], when: "seen('night_filler') >= 2 && chance(40)" },
      repeat: 'always',
      start: 'n1',
      nodes: { n1: { type: 'scene', steps: [{ line: { who: 'b', text: '还没睡？' } }], next: 'end' } },
    },
    {
      id: 'a_follow',
      heroine: 'a',
      tier: 'daily',
      trigger: { slots: ['morning'], when: "stage != 'stranger'" },
      repeat: { cooldownDays: 1 },
      start: 'n1',
      nodes: { n1: { type: 'scene', steps: [{ line: { who: 'a', text: '今天也谢谢你。' } }], next: 'end' } },
    },
    ...['a_good', 'a_lucky', 'a_crush', 'a_miss'].map((e) => endingScene(e, 'a')),
    ...['b_good', 'b_lucky', 'b_crush', 'b_miss'].map((e) => endingScene(e, 'b')),
    endingScene('common_alone', 'common'),
    endingScene('common_rain', 'common'),
  ],
  activities: [
    {
      id: 'chat_a',
      name: '陪阿遥聊天',
      slots: ['morning', 'evening'],
      companion: 'a',
      cost: { energy: 40 },
      effects: [{ add: { target: 'a.affection', value: 15 } }, { add: { target: 'a.trust', value: 10 } }],
      followEvents: ['a_follow'],
    },
    {
      id: 'chat_b',
      name: '陪贝贝聊天',
      slots: ['morning', 'evening'],
      companion: 'b',
      cost: { energy: 40 },
      effects: [{ add: { target: 'b.affection', value: 15 } }, { add: { target: 'b.trust', value: 10 } }],
    },
    {
      id: 'walk',
      name: '散步',
      slots: ['evening'],
      companion: 'any',
      available: 'day >= 2 && player.charm >= 1',
      cost: { energy: 70 },
      effects: [{ add: { target: 'a.mood', value: 9 } }],
    },
    { id: 'rest', name: '休息', slots: ['morning', 'evening'], effects: [{ add: { target: 'player.charm', value: 1 } }] },
  ],
  assets: [
    { id: 'bg_room', type: 'bg', file: 'bg/room.jpg' },
    { id: 'v_intro', type: 'video', file: 'video/intro.mp4' },
    { id: 'm_theme', type: 'bgm', file: 'bgm/theme.mp3' },
    { id: 'p_a', type: 'portrait', file: 'portrait/a.png', heroine: 'a' },
  ],
};

/** 每次返回一份独立的拷贝，可按测试需要改动 */
export function storyWith(mutate?: (raw: Raw) => void): Raw {
  const raw = JSON.parse(JSON.stringify(story)) as Raw;
  mutate?.(raw);
  return raw;
}
