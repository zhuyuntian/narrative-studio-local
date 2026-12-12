/**
 * 新建工程用的模板。每个模板都应当零错误零警告、能走到结局（见 tests/templates.test.ts）。
 * 一张剧情图一个文件，文件名即 id。
 */
import type { ProjectFiles } from './files.ts';

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
}

interface Template extends TemplateInfo {
  build(): Omit<ProjectFiles, 'manifest'> & { modules: string[]; entry?: string; manifest?: Data };
}

type Data = Record<string, unknown>;

const flowFiles = (flows: (Data & { id: string })[]) => flows.map((f) => ({ file: `${f.id}.yaml`, values: [f] }));
const characterFiles = (characters: (Data & { id: string })[]) =>
  characters.map((c) => ({ file: `${c.id}.yaml`, value: c }));

const flow = (id: string, kind: string, title: string, nodes: Data, extra: Data = {}) => ({
  id,
  owner: 'common',
  kind,
  title,
  start: 'n1',
  nodes,
  ...extra,
});

const narration = (text: string) => ({ narration: text });
const line = (who: string, text: string) => ({ line: { who, text } });
const scene = (steps: Data[], next = 'end', title?: string) => ({
  type: 'scene',
  ...(title ? { title } : {}),
  steps,
  next,
});
const add = (target: string, value: number) => ({ add: { target, value } });

const endingScene = (ending: string, title: string, steps: Data[], owner = 'common') =>
  flow(`s_${ending}`, 'ending', `结局：${title}`, { n1: scene(steps) }, { owner, ext: { endings: { scene: ending } } });

const blank: Template = {
  id: 'blank',
  name: '空白',
  description: '只有一张剧情图，不启用任何玩法模块。适合短篇分支故事。',
  build: () => ({
    modules: [],
    entry: 'chapter1',
    configs: {},
    characters: [],
    flows: flowFiles([flow('chapter1', 'chapter', '第一章', { n1: scene([narration('故事从这里开始。')]) })]),
    assets: [],
  }),
};

const drama: Template = {
  id: 'drama',
  name: '抉择剧',
  description: '分章推进，章有先后：两章各几节、一个中途坏结局、两个最终结局，第一章的选择影响第二章。',
  build: () => ({
    modules: ['stats', 'endings', 'chapters'],
    entry: 'dock',
    manifest: {
      chapters: [
        {
          id: 'ch1',
          title: '接头',
          summary: '雨夜在码头和搭档接头，身份差点暴露。',
          sections: ['dock', 'memory', 'caught'],
        },
        { id: 'ch2', title: '撤离', summary: '撤离的命令到了，回不回去接应搭档。', sections: ['escape', 'rescue', 'depart'] },
      ],
    },
    configs: {
      stats: { character: { trust: { min: 0, max: 100 } }, focus: ['trust'] },
      endings: {
        epilogues: [
          // 只能通过结束节点锁定进入，条件写 false，避免正常结算时被选中
          { id: 'exposed', title: '身份暴露', when: 'false' },
          { id: 'together', title: '并肩到底', when: 'partner.trust >= 80' },
          { id: 'alone', title: '独自撤离' },
        ],
      },
      chapters: { carry: 'keep' },
    },
    characters: characterFiles([
      { id: 'partner', name: '搭档', profile: '和你单线联系的人。', ext: { stats: { initial: { trust: 40 } } } },
    ]),
    flows: flowFiles([
      // 第一章 接头
      flow('dock', 'section', '码头接头', {
        n1: scene([{ bg: 'bg_dock' }, narration('雨下了一整夜。'), line('partner', '东西带来了吗？')], 'ask'),
        ask: {
          type: 'choice',
          prompt: '你怎么回答？',
          options: [
            { text: '直接交给对方', effects: [add('partner.trust', 25)], next: 'go' },
            { text: '先试探一下', next: 'go' },
            { text: '当众亮出身份', next: 'bad' },
          ],
        },
        go: { type: 'jump', to: 'memory' },
        bad: { type: 'jump', to: 'caught' },
      }),
      flow('memory', 'section', '回忆：初次见面', {
        n1: scene([narration('三年前，你们第一次见面。'), line('partner', '以后背后就交给你了。')], 'next'),
        next: { type: 'jump', to: 'escape' },
      }),
      flow('caught', 'section', '中途坏结局', {
        n1: scene([narration('周围的人同时转过头来。')], 'over'),
        over: { type: 'end', ending: 'exposed' },
      }),
      // 第二章 撤离
      flow('escape', 'section', '撤离命令', {
        n1: scene([narration('三天后，撤离的命令到了。')], 'mood'),
        // 第一章的选择在这里生效
        mood: { type: 'branch', cases: [{ when: 'partner.trust >= 60', next: 'note' }], else: 'ask' },
        note: scene([narration('口袋里多了一张字条：搭档提前替你安排了退路。')], 'ask'),
        ask: {
          type: 'choice',
          options: [
            { text: '回去接应搭档', effects: [add('partner.trust', 20)], next: 'back' },
            { text: '按原计划撤离', next: 'leave' },
          ],
        },
        back: { type: 'jump', to: 'rescue' },
        leave: { type: 'jump', to: 'depart' },
      }),
      flow('rescue', 'section', '回去接应', {
        n1: scene([narration('你掉头冲回了仓库。'), line('partner', '你怎么回来了？')], 'over'),
        over: { type: 'end' },
      }),
      flow('depart', 'section', '按原计划撤离', {
        n1: scene([narration('你没有回头。')], 'over'),
        over: { type: 'end' },
      }),
      endingScene('exposed', '身份暴露', [narration('枪声响起。你没能走出码头。')]),
      endingScene('together', '并肩到底', [narration('天亮时，你们一起上了船。')]),
      endingScene('alone', '独自撤离', [narration('船开了，岸上没有那个身影。')]),
    ]),
    assets: [
      { id: 'bg_dock', type: 'bg', file: 'media/bg_dock.jpg', status: 'placeholder', description: '雨夜的码头，远处有汽笛' },
    ],
  }),
};

const dating: Template = {
  id: 'dating',
  name: '恋爱养成',
  description: '按天和时段推进：日程活动、好感、关系阶段、告白、多结局。带一个角色和两个事件。',
  build: () => ({
    modules: ['stats', 'relations', 'exclusive', 'calendar', 'pool', 'endings'],
    configs: {
      stats: { character: { affection: { min: 0, max: 100 } }, focus: ['affection'] },
      relations: { stages: ['stranger', 'friend', 'girlfriend', 'ex'] },
      exclusive: { stage: 'girlfriend', formerStage: 'ex' },
      calendar: {
        slots: ['day', 'night'],
        endDay: 7,
        plan: [{ events: 'story' }, { schedule: true }],
        activities: [
          { id: 'chat', name: '找她聊天', slots: ['day', 'night'], companion: 'lin', effects: [add('lin.affection', 6)] },
          { id: 'rest', name: '一个人休息', slots: ['day', 'night'] },
        ],
      },
      pool: { kinds: { main: { rank: 2, group: 'story' }, confession: { rank: 1, group: 'story' } } },
      endings: {},
    },
    characters: characterFiles([
      {
        id: 'lin',
        name: '林晚',
        profile: '同年级的转学生。',
        ext: {
          stats: { initial: { affection: 20 } },
          relations: { initial: 'stranger', thresholds: { friend: 'affection >= 25', girlfriend: 'affection >= 50' } },
          endings: [
            { id: 'lin_together', title: '在一起', when: "stage == 'girlfriend'" },
            { id: 'lin_apart', title: '擦肩而过' },
          ],
        },
      },
    ]),
    flows: flowFiles([
      flow(
        'meet',
        'main',
        '第一次见面',
        {
          n1: scene([narration('开学第一天。'), line('lin', '同学，图书馆怎么走？')], 'ask'),
          ask: {
            type: 'choice',
            options: [
              {
                text: '带她过去',
                effects: [add('lin.affection', 10), { stage: { character: 'lin', to: 'friend' } }],
                next: 'end',
              },
              { text: '指个方向', next: 'end' },
            ],
          },
        },
        { owner: 'lin', ext: { pool: { trigger: { slots: ['day'], days: { from: 1, to: 1 } } } } },
      ),
      flow(
        'rooftop',
        'confession',
        '天台',
        {
          n1: scene([line('lin', '今晚的风好舒服。')], 'ask'),
          ask: {
            type: 'choice',
            options: [
              { text: '向她告白', next: 'confess' },
              { text: '再等等', next: 'end' },
            ],
          },
          confess: { type: 'confess', character: 'lin', success: 'yes', fail: 'no' },
          yes: scene([line('lin', '我也是。')]),
          no: scene([line('lin', '对不起，再给我一点时间。')]),
        },
        {
          owner: 'lin',
          ext: { pool: { trigger: { slots: ['night'], when: "affection >= 50 && partner == 'none'" }, repeat: { cooldownDays: 2 } } },
        },
      ),
      endingScene('lin_together', '在一起', [line('lin', '以后也请多指教。')], 'lin'),
      endingScene('lin_apart', '擦肩而过', [narration('毕业那天，你们只是点了点头。')], 'lin'),
    ]),
    assets: [],
  }),
};

const all: Template[] = [blank, drama, dating];

export const templates: TemplateInfo[] = all.map(({ id, name, description }) => ({ id, name, description }));

/** 用模板生成一个新工程的全部数据 */
export function createFromTemplate(
  templateId: string,
  project: { id: string; name: string; screen?: { width: number; height: number } },
): ProjectFiles {
  const template = all.find((t) => t.id === templateId);
  if (!template) throw new Error(`没有这个模板：${templateId}`);
  const { modules, entry, manifest, ...files } = template.build();
  return {
    manifest: {
      format: 1,
      id: project.id,
      name: project.name,
      version: '1',
      modules,
      ...(entry ? { entry } : {}),
      ...(project.screen ? { screen: project.screen } : {}),
      ...manifest,
    },
    ...files,
  };
}
