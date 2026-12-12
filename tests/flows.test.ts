/** 跨剧情图的跳转与调用、配音音效、节点标题备注、试玩入口，以及相应的检查 */
import { newGame, replay, step, type Action, type Command, type NewGameOptions, type Project } from '@studio/kernel';
import { buildProject, toRawProject, type ProjectFiles } from '@studio/project';
import { runSim } from '@studio/sim';
import { describe, expect, it } from 'vitest';
import { compile } from './fixtures/build.ts';

type Nodes = Record<string, Record<string, unknown>>;

const flow = (id: string, nodes: Nodes, extra: Record<string, unknown> = {}) => ({
  id,
  owner: 'common',
  kind: 'chapter',
  start: 'n1',
  nodes,
  ...extra,
});

const say = (text: string, next = 'end') => ({ type: 'scene', steps: [{ narration: text }], next });

function project(flows: unknown[], extra: Partial<ProjectFiles> & { manifest?: Record<string, unknown> } = {}): ProjectFiles {
  const { manifest, ...rest } = extra;
  return {
    manifest: {
      format: 1,
      id: 'jumps',
      name: '分章节',
      version: '1',
      entry: 'main',
      variables: { 'player.trust': { min: 0, max: 100, initial: 0 } },
      ...manifest,
    },
    configs: {},
    characters: [],
    flows: [{ file: 'all.yaml', values: flows }],
    assets: [],
    ...rest,
  };
}

/** 一直点"继续"、选项总选第一个，直到结束 */
function playThrough(p: Project, opts: Partial<NewGameOptions> = {}) {
  const options = { seed: 1, runId: 't', ...opts };
  let r = newGame(p, options);
  const commands: Command[] = [...r.commands];
  const actions: Action[] = [];
  let deepest = r.state.callStack?.length ?? 0;
  for (let i = 0; r.state.pending?.kind !== 'finished'; i++) {
    if (i > 500) throw new Error('没有结束');
    const pending = r.state.pending;
    const action: Action = pending?.kind === 'choice' ? { t: 'choose', index: pending.visible[0] ?? 0 } : { t: 'advance' };
    actions.push(action);
    r = step(p, r.state, action);
    commands.push(...r.commands);
    deepest = Math.max(deepest, r.state.callStack?.length ?? 0);
  }
  const heard = commands.flatMap((c) => (c.t === 'narration' ? [c.text] : []));
  return { state: r.state, commands, actions, heard, deepest, options };
}

const issuesOf = (files: ProjectFiles) => buildProject(toRawProject(files)).issues;
const messages = (files: ProjectFiles, severity: 'error' | 'warning') =>
  issuesOf(files)
    .filter((i) => i.severity === severity)
    .map((i) => `${i.where}：${i.message}`)
    .join('\n');

describe('跳转', () => {
  const files = project([
    flow('main', { n1: say('第一章', 'go'), go: { type: 'jump', to: 'ch2' } }),
    flow('ch2', { n1: say('第二章') }),
  ]);

  it('进入目标剧情图，播完后不返回', () => {
    expect(messages(files, 'error')).toBe('');
    expect(messages(files, 'warning')).toBe('');
    const r = playThrough(compile(files));
    expect(r.heard).toEqual(['第一章', '第二章']);
    expect(r.state.visits.ch2?.count).toBe(1);
    expect(r.state).not.toHaveProperty('callStack');
  });
});

describe('调用', () => {
  const files = project([
    flow('main', {
      n1: say('开头', 'c'),
      c: { type: 'call', flow: 'memory', next: 'back' },
      back: say('回到现在', 'last'),
      // next 为 end 的调用：返回后调用方也随之结束
      last: { type: 'call', flow: 'coda', next: 'end' },
    }),
    flow('memory', { n1: say('回忆', 'deeper'), deeper: { type: 'call', flow: 'detail', next: 'out' }, out: say('回忆结束') }),
    flow('detail', { n1: say('细节') }),
    flow('coda', { n1: say('尾声') }),
  ]);

  it('播完目标后回到原处，可以嵌套', () => {
    expect(messages(files, 'error')).toBe('');
    expect(messages(files, 'warning')).toBe('');
    const r = playThrough(compile(files));
    expect(r.heard).toEqual(['开头', '回忆', '细节', '回忆结束', '回到现在', '尾声']);
    expect(r.deepest).toBe(2);
    expect(r.commands.flatMap((c) => (c.t === 'flowResume' ? [c.flowId] : []))).toEqual(['memory', 'main']);
    expect(r.state).not.toHaveProperty('callStack');
  });

  it('调用中的状态可存档，重放结果相同', () => {
    const p = compile(files);
    const r = playThrough(p);
    expect(replay(p, r.options, r.actions).state).toEqual(r.state);
    const middle = replay(p, r.options, r.actions.slice(0, 2)).state;
    expect(middle.callStack?.length).toBe(2);
    expect(JSON.parse(JSON.stringify(middle))).toEqual(middle);
  });

  it('被调用的图里跳转走，目标播完后回到最初的调用方', () => {
    const r = playThrough(
      compile(
        project([
          flow('main', { n1: { type: 'call', flow: 'a', next: 'back' }, back: say('返回') }),
          flow('a', { n1: say('甲', 'go'), go: { type: 'jump', to: 'b' } }),
          flow('b', { n1: say('乙') }),
        ]),
      ),
    );
    expect(r.heard).toEqual(['甲', '乙', '返回']);
  });

  it('被调用的图里走到结束节点：整局结束，不再返回', () => {
    const r = playThrough(
      compile(
        project([
          flow('main', { n1: { type: 'call', flow: 'trap', next: 'back' }, back: say('不该出现') }),
          flow('trap', { n1: { type: 'end', steps: [{ narration: '你牺牲了' }] } }),
        ]),
      ),
    );
    expect(r.heard).toEqual(['你牺牲了']);
    expect(r.state.run.status).toBe('finished');
    expect(r.state).not.toHaveProperty('callStack');
  });

  it('中途坏结局：锁定通用结局并播放结局场景', () => {
    const files = project(
      [
        flow('main', { n1: { type: 'call', flow: 'trap', next: 'end' } }),
        flow('trap', { n1: { type: 'end', ending: 'death' } }),
        flow('s_death', { n1: say('结局：牺牲') }, { kind: 'ending', ext: { endings: { scene: 'death' } } }),
        flow('s_alive', { n1: say('结局：幸存') }, { kind: 'ending', ext: { endings: { scene: 'alive' } } }),
      ],
      {
        manifest: { modules: ['endings'] },
        configs: { endings: { epilogues: [{ id: 'death', title: '牺牲', when: 'false' }, { id: 'alive', title: '幸存' }] } },
      },
    );
    expect(messages(files, 'error')).toBe('');
    expect(messages(files, 'warning')).toBe('');
    expect(playThrough(compile(files)).heard).toEqual(['结局：牺牲']);
  });

  it('带条件的递归超过层数上限时报错', () => {
    const files = project([
      flow('main', {
        n1: { type: 'choice', options: [{ text: '再深入', next: 'c' }, { text: '停', next: 'end' }] },
        c: { type: 'call', flow: 'main', next: 'end' },
      }),
    ]);
    expect(messages(files, 'error')).toBe('');
    expect(() => playThrough(compile(files))).toThrow(/嵌套超过/);
  });

  it('在日历事件里调用：返回后照常推进时段', () => {
    const files = project(
      [
        flow('daily', { n1: say('早上', 'c'), c: { type: 'call', flow: 'aside', next: 'back' }, back: say('出门') }, {
          kind: 'daily',
          ext: { pool: { trigger: { slots: ['day'] }, repeat: 'always' } },
        }),
        flow('aside', { n1: say('插曲') }),
      ],
      {
        manifest: { entry: undefined, modules: ['calendar', 'pool'] },
        configs: {
          calendar: { slots: ['day'], endDay: 2, plan: [{ events: 'main' }] },
          pool: { kinds: { daily: { rank: 1, group: 'main' } } },
        },
      },
    );
    expect(messages(files, 'error')).toBe('');
    const r = playThrough(compile(files));
    expect(r.heard).toEqual(['早上', '插曲', '出门', '早上', '插曲', '出门']);
  });
});

describe('跨剧情图的检查', () => {
  it('目标不存在或是草稿时报错', () => {
    const text = messages(
      project([
        flow('main', { n1: { type: 'call', flow: 'nowhere', next: 'j' }, j: { type: 'jump', to: 'wip' } }),
        flow('wip', { n1: say('未完成') }, { status: 'draft' }),
      ]),
      'error',
    );
    expect(text).toMatch(/目标剧情图 nowhere 不存在/);
    expect(text).toMatch(/目标剧情图 wip 还是草稿/);
  });

  it('走不到的剧情图给警告，互相指向的孤岛也算；草稿不算', () => {
    const text = messages(
      project([
        flow('main', { n1: say('开头'), orphan: { type: 'jump', to: 'b' } }),
        flow('b', { n1: say('只有不可达节点指向它') }),
        flow('c', { n1: say('丙', 'j'), j: { type: 'jump', to: 'd' } }),
        flow('d', { n1: say('丁', 'j'), j: { type: 'jump', to: 'c' } }),
        flow('e', { n1: say('草稿') }, { status: 'draft' }),
      ]),
      'warning',
    );
    for (const id of ['b', 'c', 'd']) expect(text).toContain(`剧情图 ${id}：永远走不到`);
    expect(text).not.toContain('剧情图 e：永远走不到');
    expect(text).not.toContain('剧情图 main：永远走不到');
  });

  const loopErrors = (flows: unknown[]) =>
    issuesOf(project(flows)).filter((i) => i.severity === 'error' && i.message.includes('循环'));

  it('没有停顿也没有条件的循环报错，每个循环只报一次', () => {
    const cases: unknown[][] = [
      [flow('main', { n1: { type: 'jump', to: 'b' } }), flow('b', { n1: { type: 'jump', to: 'main' } })],
      [flow('main', { n1: { type: 'effect', effects: [{ add: { target: 'player.trust', value: 1 } }], next: 'n1' } })],
      [flow('main', { n1: { type: 'call', flow: 'main', next: 'end' } })],
      // 经由"返回"形成的循环
      [
        flow('main', { n1: { type: 'call', flow: 'b', next: 'n1' } }),
        flow('b', { n1: { type: 'effect', effects: [{ flag: { name: 'x', value: true } }], next: 'end' } }),
      ],
    ];
    for (const flows of cases) expect(loopErrors(flows)).toHaveLength(1);
  });

  it('中间有对白、选项或分支条件的循环不报', () => {
    expect(loopErrors([flow('main', { n1: say('又一次', 'j'), j: { type: 'jump', to: 'main' } })])).toEqual([]);
    expect(
      loopErrors([
        flow('main', {
          n1: { type: 'effect', effects: [{ add: { target: 'player.trust', value: 10 } }], next: 'b' },
          b: { type: 'branch', cases: [{ when: 'player.trust >= 50', next: 'end' }], else: 'n1' },
        }),
      ]),
    ).toEqual([]);
  });
});

describe('配音、音效、节点标题与备注', () => {
  const assets = [
    { id: 'v_hello', type: 'voice', file: 'media/v_hello.mp3', description: '男声，低沉' },
    { id: 's_horn', type: 'sfx', file: 'media/s_horn.mp3' },
  ];
  const files = project(
    [
      flow('main', {
        n1: {
          type: 'scene',
          title: '码头接头',
          note: '雨夜',
          steps: [{ sfx: 's_horn' }, { line: { who: '方敏', text: '东西带来了吗？', voice: 'v_hello' } }],
          next: 'end',
        },
      }),
    ],
    { assets },
  );

  it('音效与配音作为指令交给播放器，标题备注保留', () => {
    expect(messages(files, 'error')).toBe('');
    const p = compile(files);
    expect(p.flowById.get('main')?.nodes.n1).toMatchObject({ title: '码头接头', note: '雨夜' });
    const { commands } = playThrough(p);
    expect(commands).toContainEqual({ t: 'playSfx', asset: 's_horn' });
    expect(commands.flatMap((c) => (c.t === 'showLine' ? [c.line.voice] : []))).toEqual(['v_hello']);
  });

  it('素材没登记时报错', () => {
    const text = messages({ ...files, assets: [] }, 'error');
    expect(text).toMatch(/s_horn/);
    expect(text).toMatch(/v_hello/);
  });

  it('模块节点也能带标题；标题类型不对时报错', () => {
    const withModule = project(
      [flow('main', { n1: { type: 'confess', title: '天台', character: 'a', success: 'end', fail: 'end' } })],
      {
        manifest: { modules: ['relations', 'exclusive'] },
        configs: { relations: { stages: ['stranger', 'girlfriend', 'ex'] }, exclusive: { stage: 'girlfriend', formerStage: 'ex' } },
        characters: [{ file: 'a.yaml', value: { id: 'a', name: '甲', ext: { relations: { initial: 'stranger', thresholds: {} } } } }],
      },
    );
    expect(messages(withModule, 'error')).toBe('');
    expect(messages(project([flow('main', { n1: { ...say('x'), title: 3 } })]), 'error')).toMatch(/title/);
  });
});

describe('从指定剧情图试玩', () => {
  const p = compile(
    project([
      flow('main', { n1: say('开头', 'j'), j: { type: 'jump', to: 'ch2' } }),
      flow('ch2', {
        n1: { type: 'branch', cases: [{ when: "flag('met') && player.trust >= 30", next: 'warm' }], else: 'cold' },
        warm: say('老朋友'),
        cold: say('你是谁'),
      }),
    ]),
  );

  it('可以指定起点并预设变量与开关，且能重放', () => {
    const r = playThrough(p, { debug: { flow: 'ch2', vars: { 'player.trust': 500 }, flags: { met: true } } });
    expect(r.heard).toEqual(['老朋友']);
    expect(r.state.vars['player.trust']).toBe(100);
    expect(replay(p, r.options, r.actions).state).toEqual(r.state);
    expect(playThrough(p, { debug: { flow: 'ch2' } }).heard).toEqual(['你是谁']);
    expect(playThrough(p).heard).toEqual(['开头', '你是谁']);
  });

  it('预设未声明的变量时报错', () => {
    expect(() => newGame(p, { seed: 1, runId: 't', debug: { vars: { 'player.luck': 1 } } })).toThrow(/player\.luck/);
  });
});

describe('模拟器', () => {
  it('统计跳转与调用进入的剧情图', () => {
    const p = compile(
      project([
        flow('main', { n1: { type: 'call', flow: 'a', next: 'j' }, j: { type: 'jump', to: 'b' } }),
        flow('a', { n1: say('甲') }),
        flow('b', { n1: say('乙') }),
      ]),
    );
    const report = runSim(p, { runs: 20, seed: 1, maxStamp: 10, maxActions: 100 });
    expect(report).toMatchObject({ finished: 20, errors: 0, neverFired: [] });
    expect(report.flowCounts).toEqual({ main: 20, a: 20, b: 20 });
  });
});
