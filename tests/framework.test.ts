/** 框架自身的行为：不依赖任何具体游戏 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkInvariants,
  newGame,
  replay,
  step,
  type Action,
  type GameState,
  type Project,
  type StepResult,
} from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { buildProject, loadProject, toRawProject, writeProject, type ProjectFiles } from '@studio/project';
import { runSim } from '@studio/sim';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compile, storyFiles } from './fixtures/build.ts';
import { storyWith, type Raw } from './fixtures/story.ts';

function nextAction(s: GameState, n: number): Action {
  const p = s.pending;
  if (p?.kind === 'choice') return { t: 'choose', index: p.visible[n % p.visible.length] ?? 0 };
  if (p?.kind === 'schedule') return { t: 'schedule', activity: p.activities[n % p.activities.length] ?? '' };
  return { t: 'advance' };
}

const errorsOf = (files: ProjectFiles) =>
  buildProject(toRawProject(files))
    .issues.filter((i) => i.severity === 'error')
    .map((i) => `${i.where}：${i.message}`)
    .join('\n');

/** 一部不启用任何玩法模块的线性短篇 */
const linear: ProjectFiles = {
  manifest: {
    format: 1,
    id: 'linear',
    name: '短篇',
    version: '1',
    entry: 'story',
    variables: { 'player.courage': { min: 0, max: 10, initial: 1 } },
  },
  configs: {},
  characters: [{ file: 'guide.yaml', value: { id: 'guide', name: '向导' } }],
  flows: [
    {
      file: 'story.yaml',
      values: [
        {
          id: 'story',
          owner: 'common',
          kind: 'chapter',
          start: 'hello',
          nodes: {
            hello: { type: 'scene', steps: [{ line: { who: 'guide', text: '走吗？' } }], next: 'ask' },
            ask: {
              type: 'choice',
              options: [
                { text: '走', effects: [{ add: { target: 'player.courage', value: 20 } }, { flag: { name: 'went', value: true } }], next: 'check' },
                { text: '不走', next: 'check' },
              ],
            },
            check: { type: 'branch', cases: [{ when: "flag('went') && player.courage == 10", next: 'brave' }], else: 'stay' },
            brave: { type: 'end', steps: [{ narration: '出发了。' }] },
            stay: { type: 'scene', steps: [{ narration: '留下了。' }], next: 'end' },
          },
        },
      ],
    },
  ],
  assets: [],
};

describe('内核单独就能跑线性剧情', () => {
  const project = compile(linear);
  const play = (index: number) => {
    let r = newGame(project, { seed: 1, runId: 'l' });
    const commands = [...r.commands];
    while (r.state.pending?.kind !== 'finished') {
      r = step(project, r.state, r.state.pending?.kind === 'choice' ? { t: 'choose', index } : { t: 'advance' });
      commands.push(...r.commands);
    }
    return { state: r.state, commands };
  };

  it('分支、变量限幅与结束节点', () => {
    const r = play(0);
    expect(r.state.vars['player.courage']).toBe(10);
    expect(r.state.run.status).toBe('finished');
    expect(r.commands.some((c) => c.t === 'narration' && c.text === '出发了。')).toBe(true);
  });

  it('剧情图自然播完也能结束', () => {
    const r = play(1);
    expect(r.state.run.status).toBe('finished');
    expect(r.commands.some((c) => c.t === 'narration' && c.text === '留下了。')).toBe(true);
  });

  it('没有驱动模块又没写 entry 时报错', () => {
    const manifest = { ...(linear.manifest as Record<string, unknown>) };
    delete manifest.entry;
    expect(errorsOf({ ...linear, manifest })).toMatch(/entry/);
  });
});

describe('唯一恋人规则由引擎强制', () => {
  const grantByStage = (raw: Raw) => {
    raw.events[0].nodes.pick.options[0].effects = [{ stage: { heroine: 'a', to: 'crush' } }];
  };

  it('剧情用 stage 直接授予独占阶段：校验不通过', () => {
    const files = storyFiles(storyWith(grantByStage));
    const flow = files.flows[0]?.values[0] as { nodes: { pick: { options: { effects: unknown[] }[] } } };
    flow.nodes.pick.options[0]!.effects = [{ stage: { character: 'a', to: 'girlfriend' } }];
    expect(errorsOf(files)).toMatch(/由规则授予/);
  });

  it('即使跳过校验，运行时也拒绝', () => {
    const files = storyFiles(storyWith(grantByStage));
    const flow = files.flows[0]?.values[0] as { nodes: { pick: { options: { effects: unknown[] }[] } } };
    flow.nodes.pick.options[0]!.effects = [{ stage: { character: 'a', to: 'girlfriend' } }];
    const { project } = buildProject(toRawProject(files));
    let r: StepResult = newGame(project as Project, { seed: 1, runId: 'x' });
    while (r.state.pending?.kind === 'advance') r = step(project as Project, r.state, { t: 'advance' });
    expect(() => step(project as Project, r.state, { t: 'choose', index: 0 })).toThrow(/不能用 stage/);
  });

  it('随机操作序列下规则与数值范围始终成立', () => {
    const project = compile(storyFiles(storyWith()));
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), fc.array(fc.nat(), { minLength: 20, maxLength: 200 }), (seed, picks) => {
        let r = newGame(project, { seed, runId: 'p' });
        for (const n of picks) {
          if (r.state.pending?.kind === 'finished') break;
          r = step(project, r.state, nextAction(r.state, n));
          expect(checkInvariants(project, r.state)).toEqual([]);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe('确定性与可存档', () => {
  const project = compile(storyFiles(storyWith()));

  it('同样的种子与动作重放得到相同状态；状态只含 JSON 值；step 不改入参', () => {
    let r = newGame(project, { seed: 5, runId: 'r' });
    const actions: Action[] = [];
    for (let i = 0; i < 300 && r.state.pending?.kind !== 'finished'; i++) {
      const a = nextAction(r.state, i * 7 + 3);
      const before = JSON.stringify(r.state);
      const next = step(project, r.state, a);
      expect(JSON.stringify(r.state)).toBe(before);
      actions.push(a);
      r = next;
    }
    expect(replay(project, { seed: 5, runId: 'r' }, actions).state).toEqual(r.state);
    expect(JSON.parse(JSON.stringify(r.state))).toEqual(r.state);
  });

  it('模拟器跑完测试故事没有错误', () => {
    const report = runSim(project, { runs: 200, seed: 1, maxStamp: 60, maxActions: 10_000 });
    expect(report.errors).toBe(0);
    expect(report.finished).toBeGreaterThan(150);
  });
});

describe('工程解析与校验', () => {
  it('引用错误能报出来', () => {
    const files = storyFiles(
      storyWith((raw) => {
        raw.events[0].nodes.pick.options[0].next = 'nowhere';
        raw.events[0].nodes.pick.options[1].when = "a.charm > 1 || girlfriend == 'zed'";
        raw.events[0].nodes.n1.steps[0] = { bg: 'bg_missing' };
        raw.activities[0].followEvents = ['scene_a_good'];
      }),
    );
    const { issues } = buildProject(toRawProject(files));
    const text = issues.map((i) => i.message).join('\n');
    expect(text).toMatch(/跳转目标 nowhere 不存在/);
    expect(text).toMatch(/未知的角色属性 a\.charm/);
    expect(text).toMatch(/girlfriend 不会等于 'zed'/);
    expect(text).toMatch(/bg_missing/);
    expect(text).toMatch(/不属于事件池/);
  });

  it('模块依赖缺失、节点类型没有模块认领时报错', () => {
    const files = storyFiles(storyWith());
    const manifest = files.manifest as { modules: string[] };
    expect(errorsOf({ ...files, manifest: { ...manifest, modules: ['exclusive'] } })).toMatch(/需要同时启用模块 relations/);
    expect(errorsOf({ ...files, manifest: { ...manifest, modules: ['stats', 'relations', 'calendar', 'pool', 'endings'] } })).toMatch(
      /confess/,
    );
    expect(standardModules.map((m) => m.id)).toContain('exclusive');
  });

  it('写盘后加载得到可用工程，问题能指到文件与行号', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-project-'));
    try {
      writeProject(dir, storyFiles(storyWith()));
      expect(loadProject(dir).issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(() => writeProject(dir, storyFiles(storyWith()))).toThrow(/--force/);
      writeFileSync(join(dir, 'modules', 'relations.yaml'), 'stages:\n  - stranger\nunknown: 1\n');
      const bad = loadProject(dir).issues.find((i) => i.message.includes('unknown'));
      expect(bad?.loc?.file).toBe('modules/relations.yaml');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('不是工程的非空目录不写入', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-other-'));
    try {
      writeFileSync(join(dir, 'keep.txt'), 'x');
      expect(() => writeProject(dir, linear, { force: true })).toThrow(/不是工程文件夹/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
