/** 第 11 段：限时选择（格式与内核的超时操作、检查、批量模拟、试玩的显示） */
import { newGame, replay, step, type Action, type Command, type Project, type StepResult } from '@studio/kernel';
import { buildProject, createFromTemplate, formatIssue, toRawProject } from '@studio/project';
import type { ProjectFiles } from '@studio/project/files';
import { runSim } from '@studio/sim';
import { describe, expect, it } from 'vitest';
import { absorbPlay, EMPTY_PROGRESS } from '../apps/editor/src/model/chapter-progress.ts';
import { applyEntry, pendingView, sceneOf, startPlay } from '../apps/editor/src/model/play.ts';

type Data = Record<string, unknown>;

const flowOf = (files: ProjectFiles, id: string) =>
  files.flows.flatMap((f) => f.values as Data[]).find((f) => f.id === id) as Data & { nodes: Record<string, Data> };

/** 抉择剧模板，第一章的"东西带来了吗"改成限时；patch 再改 */
function drama(patch: (ask: Data, files: ProjectFiles) => void) {
  const files = createFromTemplate('drama', { id: 'tm', name: '限时' });
  const dock = flowOf(files, 'dock');
  dock.nodes.late = { type: 'scene', steps: [{ narration: '你犹豫了，对方先开了枪。' }], next: 'end' };
  patch(dock.nodes.ask as Data, files);
  const { project, issues } = buildProject(toRawProject(files));
  return { project, issues: issues.map(formatIssue) };
}

const must = (p: Project | null): Project => {
  if (!p) throw new Error('无法编译');
  return p;
};

/** 一路"继续"到第一个选择 */
function toChoice(project: Project): { res: StepResult; commands: Command[]; actions: Action[] } {
  let res = newGame(project, { seed: 1, runId: 't' });
  const commands = [...res.commands];
  const actions: Action[] = [];
  while (res.state.pending?.kind === 'advance') {
    actions.push({ t: 'advance' });
    res = step(project, res.state, { t: 'advance' });
    commands.push(...res.commands);
  }
  return { res, commands, actions };
}

const narrations = (cs: readonly Command[]) => cs.flatMap((c) => (c.t === 'narration' ? [c.text] : []));

describe('限时选择：内核', () => {
  it('限时 5 秒、超时走单独出口：待选状态带秒数，超时走到超时那条线，记成超时', () => {
    const project = must(drama((ask) => Object.assign(ask, { timed: 5, timeout: { next: 'late' } })).project);
    const { res, commands } = toChoice(project);
    expect(res.state.pending).toMatchObject({ kind: 'choice', nodeId: 'ask', timer: 5 });
    expect(commands.find((c) => c.t === 'showChoices')).toMatchObject({ timer: 5 });
    const after = step(project, res.state, { t: 'timeout' });
    expect(after.state.choices.at(-1)).toMatchObject({ nodeId: 'ask', chosen: -1, timedOut: true });
    expect(after.commands.some((c) => c.t === 'checkpoint' && c.reason === 'choice')).toBe(true);
    expect(narrations(after.commands)).toContain('你犹豫了，对方先开了枪。');
  });

  it('改成"当作选第二项"：超时走第二项', () => {
    const project = must(drama((ask) => Object.assign(ask, { timed: 5, timeout: { option: 2 } })).project);
    const { res } = toChoice(project);
    const after = step(project, res.state, { t: 'timeout' });
    expect(after.state.choices.at(-1)).toMatchObject({ chosen: 1, timedOut: true });
    expect(after.state.vars['partner.trust']).toBe(40);
  });

  it('当作选的那一项被条件藏起来：有超时出口走出口，没有就选第一个可选的并记诊断', () => {
    const hide = (ask: Data) => {
      ((ask.options as Data[])[1] as Data).when = 'partner.trust >= 99';
    };
    const withExit = must(
      drama((ask) => {
        hide(ask);
        Object.assign(ask, { timed: 5, timeout: { option: 2, next: 'late' } });
      }).project,
    );
    const a = step(withExit, toChoice(withExit).res.state, { t: 'timeout' });
    expect(a.state.choices.at(-1)).toMatchObject({ chosen: -1, timedOut: true });

    const broken = drama((ask) => {
      hide(ask);
      Object.assign(ask, { timed: 5, timeout: { option: 2 } });
    });
    expect(broken.issues.some((i) => i.includes('这一项有出现条件'))).toBe(true);
    const p = must(broken.project);
    const b = step(p, toChoice(p).res.state, { t: 'timeout' });
    expect(b.state.choices.at(-1)).toMatchObject({ chosen: 0, timedOut: true });
    expect(b.diagnostics.map((d) => d.code)).toContain('timeout_no_way');
  });

  it('写 true 用工程默认秒数（不填为 8）；不限时的选择不能超时', () => {
    const def = must(drama((ask) => Object.assign(ask, { timed: true, timeout: { option: 1 } })).project);
    expect(toChoice(def).res.state.pending).toMatchObject({ timer: 8 });
    const six = must(
      drama((ask, files) => {
        Object.assign(ask, { timed: true, timeout: { option: 1 } });
        (files.manifest as Data).choiceSeconds = 6;
      }).project,
    );
    expect(toChoice(six).res.state.pending).toMatchObject({ timer: 6 });

    const plain = must(drama(() => undefined).project);
    const { res } = toChoice(plain);
    expect(res.state.pending).not.toHaveProperty('timer');
    expect(() => step(plain, res.state, { t: 'timeout' })).toThrow('没有限时');
  });

  it('超时是一个普通操作：重放结果相同', () => {
    const project = must(drama((ask) => Object.assign(ask, { timed: 5, timeout: { next: 'late' } })).project);
    const { res, actions } = toChoice(project);
    const once = step(project, res.state, { t: 'timeout' });
    const again = replay(project, { seed: 1, runId: 't' }, [...actions, { t: 'timeout' }]);
    expect(again.state).toEqual(once.state);
  });

  it('视频中途出现：showChoices 带上视频和出现时间', () => {
    const project = must(
      drama((ask, files) => {
        Object.assign(ask, { video: 'v_standoff', appearAt: 3, idleVideo: 'v_wait' });
        (files.assets as Data[]).push(
          { id: 'v_standoff', type: 'video', file: 'media/v_standoff.mp4' },
          { id: 'v_wait', type: 'video', file: 'media/v_wait.mp4' },
        );
      }).project,
    );
    expect(toChoice(project).commands.find((c) => c.t === 'showChoices')).toMatchObject({
      video: 'v_standoff',
      appearAt: 3,
      idleVideo: 'v_wait',
    });
  });
});

describe('限时选择：检查', () => {
  const issuesOf = (patch: (ask: Data) => void) => drama(patch).issues;

  it('打开限时却没设超时后怎么走 → 错误', () => {
    expect(issuesOf((ask) => (ask.timed = 5)).some((i) => i.includes('限时选择要设置超时后怎么走'))).toBe(true);
  });
  it('当作选的项不存在 → 错误', () => {
    const issues = issuesOf((ask) => Object.assign(ask, { timed: 5, timeout: { option: 9 } }));
    expect(issues.some((i) => i.includes('超时后当作选第 9 项，但只有 3 个选项'))).toBe(true);
  });
  it('超时出口指向不存在的节点 → 错误', () => {
    const issues = issuesOf((ask) => Object.assign(ask, { timed: 5, timeout: { next: 'nowhere' } }));
    expect(issues.some((i) => i.includes('nowhere'))).toBe(true);
  });
  it('没打开限时却设了超时、没有视频却设了出现时间 → 提醒', () => {
    expect(issuesOf((ask) => (ask.timeout = { option: 1 })).some((i) => i.includes('没有打开限时'))).toBe(true);
    expect(issuesOf((ask) => (ask.appearAt = 3)).some((i) => i.includes('没有视频'))).toBe(true);
  });
  it('写对了没有问题', () => {
    const issues = issuesOf((ask) => Object.assign(ask, { timed: 5, timeout: { next: 'late' } }));
    expect(issues).toEqual([]);
  });
});

describe('限时选择：批量模拟与试玩', () => {
  const project = must(drama((ask) => Object.assign(ask, { timed: 5, timeout: { next: 'late' } })).project);

  it('批量模拟把超时当成一种可能，报告里有各限时选择的超时次数', () => {
    const report = runSim(project, { runs: 120, seed: 1, maxStamp: 60, maxActions: 5000 });
    expect(report).toMatchObject({ errors: 0, stuck: 0, finished: 120 });
    expect(report.timeouts['dock/ask']).toBeGreaterThan(0);
    expect(Object.keys(report.timeouts)).toEqual(['dock/ask']);
  });

  it('不限时的工程报告里没有超时', () => {
    const plain = must(drama(() => undefined).project);
    expect(runSim(plain, { runs: 40, seed: 1, maxStamp: 60, maxActions: 5000 }).timeouts).toEqual({});
  });

  it('试玩：等待选择时给出限时信息；超时记成"超时"；探索记录不算超时出口', () => {
    let play = startPlay(project, { seed: 1 });
    while (play.state?.pending?.kind === 'advance') play = applyEntry(project, play, { t: 'action', action: { t: 'advance' }, label: '' });
    const ctx = { characters: [], flows: [], flowId: '', assets: [], variables: [], outcomes: [], configs: {} };
    const view = pendingView(play.state!, play.last, ctx, () => undefined);
    expect(view).toMatchObject({ timing: { timer: 5 } });
    play = applyEntry(project, play, { t: 'action', action: { t: 'timeout' }, label: '超时' });
    expect(play.log.some((i) => i.t === 'player' && i.text === '超时')).toBe(true);
    const progress = absorbPlay(EMPTY_PROGRESS, play, []);
    expect(progress.explored.options['dock/ask']).toBeUndefined();
  });

  it('试玩画面：选项节点自带视频时先播它，播完循环等待视频；出现时间交给播放端', () => {
    const p = must(
      drama((ask, files) => {
        Object.assign(ask, { video: 'v_standoff', appearAt: 3, idleVideo: 'v_wait' });
        (files.assets as Data[]).push(
          { id: 'v_standoff', type: 'video', file: 'media/v_standoff.mp4' },
          { id: 'v_wait', type: 'video', file: 'media/v_wait.mp4' },
        );
      }).project,
    );
    let play = startPlay(p, { seed: 1 });
    while (play.state?.pending?.kind === 'advance') play = applyEntry(p, play, { t: 'action', action: { t: 'advance' }, label: '' });
    expect(sceneOf(play.log).video).toMatchObject({ asset: 'v_standoff', loop: false, then: 'v_wait' });
    const ctx = { characters: [], flows: [], flowId: '', assets: [], variables: [], outcomes: [], configs: {} };
    expect(pendingView(play.state!, play.last, ctx, () => undefined)).toMatchObject({ timing: { video: { appearAt: 3 } } });
  });
});
