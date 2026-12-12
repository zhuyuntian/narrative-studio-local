/** 第 10 段：回溯模块（坏结局后回到选择、结局节点的"失败后"、检查、批量模拟的回溯） */
import { newGame, replay, step, type Action, type Command, type Project, type StepResult } from '@studio/kernel';
import type { RewindService } from '@studio/modules';
import { buildProject, createFromTemplate, formatIssue, toRawProject } from '@studio/project';
import type { ProjectFiles } from '@studio/project/files';
import { runSim } from '@studio/sim';
import { describe, expect, it } from 'vitest';
import { absorbPlay, canJump, chapterTree, EMPTY_PROGRESS, type Progress } from '../apps/editor/src/model/chapter-progress.ts';
import { replaySession, rewindHistory, type Entry, type Session } from '../apps/editor/src/model/play.ts';

type Data = Record<string, unknown>;

function drama(patch: (files: ProjectFiles) => void = () => undefined, rewind = true) {
  const files = createFromTemplate('drama', { id: 'rw', name: '回溯' });
  if (rewind) {
    (files.manifest as Data).modules = [...((files.manifest as Data).modules as string[]), 'rewind'];
    files.configs.rewind = {};
  }
  patch(files);
  const { project, issues } = buildProject(toRawProject(files));
  return { project, issues: issues.map(formatIssue) };
}

const flowOf = (files: ProjectFiles, id: string) =>
  files.flows.flatMap((f) => f.values as Data[]).find((f) => f.id === id) as Data & { nodes: Data };

/** 一路"继续"，遇到选择按 picks 选；返回做过的操作、所有命令和最后的结果 */
function play(project: Project, picks: number[]) {
  let res: StepResult = newGame(project, { seed: 1, runId: 't' });
  const commands: Command[] = [...res.commands];
  const actions: Action[] = [];
  const queue = [...picks];
  for (let i = 0; i < 500 && res.state.pending?.kind !== 'finished'; i++) {
    const p = res.state.pending;
    const action: Action =
      p?.kind === 'choice' ? { t: 'choose', index: queue.shift() ?? p.visible[0] ?? 0 } : { t: 'advance' };
    actions.push(action);
    res = step(project, res.state, action);
    commands.push(...res.commands);
  }
  return { actions, commands, res };
}

const service = (project: Project) => {
  const s = project.service<RewindService>('rewind');
  if (!s) throw new Error('没有启用回溯');
  return s;
};

describe('回溯模块', () => {
  const { project, issues } = drama();
  if (!project) throw new Error('无法编译');

  it('启用后模板没有问题', () => expect(issues).toEqual([]));

  it('第一章走到"身份暴露"：是坏结局，回到上一个选择，状态和当时一样', () => {
    const { actions, commands, res } = play(project, [2]);
    expect(commands.find((c) => c.t === 'endReached')).toMatchObject({ flowId: 'caught', back: { to: 'last' } });
    const target = service(project).target(res.state);
    expect(target).toMatchObject({ kind: 'choice', chosen: 2, point: 'dock/ask#1' });
    if (target?.kind !== 'choice') throw new Error('应当回到选择');
    const back = replay(project, { seed: 1, runId: 't' }, actions.slice(0, target.actionIndex));
    expect(back.state.pending).toMatchObject({ kind: 'choice', flowId: 'dock', nodeId: 'ask' });
    expect(back.state.vars['partner.trust']).toBe(40);
    // 改选后接着往下玩，能走到最终结局
    const next = step(project, back.state, { t: 'choose', index: 0 });
    expect(next.state.vars['partner.trust']).toBe(65);
  });

  it('最后一章的结局真正结束，不能回去', () => {
    const { commands, res } = play(project, [0, 0]);
    expect(commands.find((c) => c.t === 'endReached')).toMatchObject({ flowId: 'rescue', back: null });
    expect(service(project).target(res.state)).toBeNull();
  });

  it('结局节点可以改成"真正结束"或"回到指定的选择"；这一章还没做过选择时回到这一章的开头', () => {
    const final = drama((f) => {
      (flowOf(f, 'caught').nodes.over as Data).ext = { rewind: { after: 'end' } };
    });
    if (!final.project) throw new Error('无法编译');
    expect(service(final.project).target(play(final.project, [2]).res.state)).toBeNull();

    // 第二章开头直接坏结局：这一章没有选择 → 回到这一章的开头
    const early = drama((f) => {
      const escape = flowOf(f, 'escape');
      escape.nodes.n1 = { type: 'scene', steps: [{ narration: '埋伏。' }], next: 'dead' };
      escape.nodes.dead = { type: 'end', ext: { rewind: { after: 'last' } } };
    });
    if (!early.project) throw new Error('无法编译');
    expect(early.issues.filter((i) => !i.includes('不可达') && !i.includes('永远走不到'))).toEqual([]);
    expect(service(early.project).target(play(early.project, [0]).res.state)).toEqual({ kind: 'chapterStart' });
  });

  it('"回到指定的选择"指向不存在或不是选项的节点，检查报错；没启用模块时不能写', () => {
    const bad = drama((f) => {
      (flowOf(f, 'caught').nodes.over as Data).ext = { rewind: { after: 'choice', node: 'nope', flow: 'dock' } };
      (flowOf(f, 'rescue').nodes.over as Data).ext = { rewind: { after: 'choice', node: 'go', flow: 'dock' } };
    });
    expect(bad.issues.some((i) => i.includes('失败后要回到的选择 nope 不存在'))).toBe(true);
    expect(bad.issues.some((i) => i.includes('失败后要回到的 go 不是选项节点'))).toBe(true);

    const off = drama((f) => {
      (flowOf(f, 'caught').nodes.over as Data).ext = { rewind: { after: 'last' } };
    }, false);
    expect(off.issues.some((i) => i.includes('ext.rewind：没有启用这个模块'))).toBe(true);
  });

  it('批量模拟：坏结局计入结局分布，回到选择接着跑到真正的结局', () => {
    const report = runSim(project, { runs: 200, seed: 1, maxStamp: 60, maxActions: 5000 });
    expect(report).toMatchObject({ errors: 0, stuck: 0, finished: 200 });
    expect(report.failEnds['caught/over']).toBeGreaterThan(0);
    expect(report.commonOutcomes.exposed).toBe(report.failEnds['caught/over']);
    expect((report.commonOutcomes.together ?? 0) + (report.commonOutcomes.alone ?? 0)).toBe(200);
  });

  it('不启用回溯时行为不变', () => {
    const { project: plain } = drama(() => undefined, false);
    if (!plain) throw new Error('无法编译');
    expect(play(plain, [2]).commands.some((c) => c.t === 'endReached')).toBe(false);
    expect(runSim(plain, { runs: 60, seed: 1, maxStamp: 60, maxActions: 5000 }).failEnds).toEqual({});
  });
});

describe('试玩里的回溯与剧情树', () => {
  const files = createFromTemplate('drama', { id: 'rw', name: '回溯' });
  (files.manifest as Data).modules = [...((files.manifest as Data).modules as string[]), 'rewind'];
  files.configs.rewind = {};
  const { project } = buildProject(toRawProject(files));
  if (!project) throw new Error('无法编译');
  const svc = service(project);
  // 编辑器的文档形式（文件路径 → 内容）
  const values: Record<string, unknown> = {
    'project.yaml': files.manifest,
    ...Object.fromEntries(Object.entries(files.configs).map(([id, v]) => [`modules/${id}.yaml`, v])),
    ...Object.fromEntries(files.flows.map((f) => [`flows/${f.file}`, f.values])),
  };
  const portsOf = (node: Record<string, unknown>) => {
    const type = node.type;
    if (type === 'choice') return ((node.options as Data[]) ?? []).map((_, i) => ({ path: ['options', i, 'next'], label: '' }));
    if (type === 'branch') return [...((node.cases as Data[]) ?? []).map((_, i) => ({ path: ['cases', i, 'next'], label: '' })), { path: ['else'], label: '' }];
    return 'next' in node ? [{ path: ['next'], label: '' }] : [];
  };

  /** 按 picks 一路玩到结束，返回会话 */
  const playThrough = (session: Session, picks: number[]) => {
    let play = replaySession(project, session);
    const history = [...session.history];
    const queue = [...picks];
    for (let i = 0; i < 200 && play.state?.pending?.kind !== 'finished'; i++) {
      const p = play.state?.pending;
      const entry: Entry =
        p?.kind === 'choice'
          ? { t: 'action', action: { t: 'choose', index: queue.shift() ?? 0 }, label: '选' }
          : { t: 'action', action: { t: 'advance' }, label: '' };
      history.push(entry);
      play = replaySession(project, { ...session, history });
    }
    return { session: { ...session, history }, play };
  };

  it('坏结局后回到上一个选择：截掉那个选择及之后的操作，停在选择上', () => {
    const { session, play } = playThrough({ seed: 3, history: [] }, [2]);
    const target = svc.target(play.state!);
    if (!target) throw new Error('应当能回去');
    const history = rewindHistory(session.history, play, target);
    const back = replaySession(project, { ...session, history });
    expect(back.state?.pending).toMatchObject({ kind: 'choice', flowId: 'dock', nodeId: 'ask' });
  });

  it('走完第一章：剧情树标出选过的选项和到过的结局，能从选择跳回；改选后第二章的记录换成新的，探索记录不减少', () => {
    let progress: Progress = EMPTY_PROGRESS;
    const fail = playThrough({ seed: 3, history: [] }, [2]);
    progress = absorbPlay(progress, fail.play, fail.session.history);
    const win = playThrough({ seed: 3, history: [] }, [0, 0]);
    progress = absorbPlay(progress, win.play, win.session.history);

    const tree = chapterTree(values, portsOf, 'ch1', progress);
    const ask = tree[0]?.choices[0];
    expect(ask).toMatchObject({ key: 'dock/ask', reached: true });
    expect(ask?.options.map((o) => o.explored)).toEqual([true, false, true]);
    expect(tree[2]?.ends).toEqual([{ key: 'caught/over', title: '身份暴露', reached: true }]);
    expect(canJump(values, progress, 'ch1', 'chapterCleared')).toBe(true);
    expect(progress.carries.ch2?.vars?.['partner.trust']).toBe(65);

    // 从剧情树跳回 dock/ask，改选"先试探一下"
    const path = progress.reach.ch1?.['dock/ask'];
    if (!path) throw new Error('没有记下怎么走到这里');
    const jump: Session = { seed: 9, start: { flow: 'dock', carry: path.carry }, history: path.entries };
    expect(replaySession(project, jump).state?.pending).toMatchObject({ kind: 'choice', nodeId: 'ask' });
    const again = playThrough(jump, [1, 1]);
    progress = absorbPlay(progress, again.play, again.session.history);
    expect(progress.carries.ch2?.vars?.['partner.trust']).toBe(40);
    expect(progress.explored.options['dock/ask']).toEqual([0, 1, 2]);
    expect(progress.explored.ends).toContain('caught/over');
  });
});
