/** 第 9 段：章节模块（章的先后、进章记录、带过去 / 清零、从某章开始）与检查 */
import { newGame, step, type Command, type GameState, type Project, type StepResult } from '@studio/kernel';
import { buildProject, createFromTemplate, formatIssue, toRawProject } from '@studio/project';
import type { ProjectFiles } from '@studio/project/files';
import { describe, expect, it } from 'vitest';
import { absorb, EMPTY_PROGRESS, parseProgress } from '../apps/editor/src/model/chapter-progress.ts';

type Data = Record<string, unknown>;

function drama(patch: (files: ProjectFiles) => void = () => undefined) {
  const files = createFromTemplate('drama', { id: 'ch_drama', name: '抉择剧' });
  patch(files);
  const { project, issues } = buildProject(toRawProject(files));
  return { project, issues: issues.map(formatIssue) };
}

const flowOf = (files: ProjectFiles, id: string) =>
  files.flows.flatMap((f) => f.values as Data[]).find((f) => f.id === id) as Data & { nodes: Data };

/** 一路点"继续"，遇到选择时按 picks 依次选；返回所有命令和最后的状态 */
function play(project: Project, picks: number[], start?: Parameters<typeof newGame>[1]['start']) {
  let res: StepResult = newGame(project, { seed: 1, runId: 't', ...(start ? { start } : {}) });
  const commands: Command[] = [...res.commands];
  const queue = [...picks];
  for (let i = 0; i < 500 && res.state.pending?.kind !== 'finished'; i++) {
    const p = res.state.pending;
    const action =
      p?.kind === 'choice' ? { t: 'choose' as const, index: queue.shift() ?? p.visible[0] ?? 0 } : { t: 'advance' as const };
    res = step(project, res.state, action);
    commands.push(...res.commands);
  }
  return { commands, state: res.state };
}

const of = <T extends Command['t']>(cs: Command[], t: T) => cs.filter((c): c is Extract<Command, { t: T }> => c.t === t);
const ending = (s: GameState) => (s.modules.endings as { finale: { epilogue: string | null } }).finale.epilogue;

describe('章节模块', () => {
  const { project, issues } = drama();
  if (!project) throw new Error('模板无法编译');

  it('模板没有问题', () => expect(issues).toEqual([]));

  it('一路玩下来：进第一章、走完第一章、进第二章、通关，第一章的选择带进第二章', () => {
    const { commands, state } = play(project, [0, 0]);
    expect(of(commands, 'chapterEnter').map((c) => [c.chapter, c.label, c.reset])).toEqual([
      ['ch1', '第一章 接头', false],
      ['ch2', '第二章 撤离', false],
    ]);
    expect(of(commands, 'chapterClear').map((c) => [c.chapter, c.last])).toEqual([
      ['ch1', false],
      ['ch2', true],
    ]);
    // 第一章 +25，第二章读到了它（出现了字条），再 +20
    const ch2 = of(commands, 'chapterEnter')[1];
    expect(ch2?.carry.vars?.['partner.trust']).toBe(65);
    expect(of(commands, 'narration').some((c) => c.text.includes('字条'))).toBe(true);
    expect(ending(state)).toBe('together');
  });

  it('中途坏结局不算走完', () => {
    const { commands } = play(project, [2]);
    expect(of(commands, 'chapterClear')).toEqual([]);
    expect(of(commands, 'chapterEnter').map((c) => c.chapter)).toEqual(['ch1']);
  });

  it('从菜单选第二章：用进章记录开始，和当初走进第二章时一样', () => {
    const first = play(project, [0, 0]);
    const carry = of(first.commands, 'chapterEnter')[1]?.carry;
    if (!carry) throw new Error('没有第二章的进章记录');
    const again = play(project, [0], { flow: 'escape', carry });
    expect(of(again.commands, 'chapterEnter').map((c) => [c.chapter, c.carry])).toEqual([['ch2', carry]]);
    expect(of(again.commands, 'narration').some((c) => c.text.includes('字条'))).toBe(true);
    expect(ending(again.state)).toBe('together');
    // 不带记录从第二章开始：初始值，没有字条
    const fresh = play(project, [0], { flow: 'escape' });
    expect(of(fresh.commands, 'narration').some((c) => c.text.includes('字条'))).toBe(false);
    expect(ending(fresh.state)).toBe('alone');
  });

  it('旧记录里认不出的数值、剧情图、模块丢掉，缺的用初始值', () => {
    const res = newGame(project, {
      seed: 1,
      runId: 't',
      start: {
        flow: 'escape',
        carry: { vars: { 'partner.trust': 70, 'gone.x': 5 }, visits: { nope: { count: 1, stamp: 0 } }, modules: { old: 1 } },
      },
    });
    expect(res.state.vars['partner.trust']).toBe(70);
    expect(res.state.vars['gone.x']).toBeUndefined();
    expect(res.state.visits.nope).toBeUndefined();
    expect(res.state.modules.old).toBeUndefined();
  });

  it('选了清零：进第二章时回到初始值', () => {
    const reset = drama((f) => {
      f.configs.chapters = { carry: 'reset' };
    });
    if (!reset.project) throw new Error('无法编译');
    const { commands, state } = play(reset.project, [0, 0]);
    const ch2 = of(commands, 'chapterEnter')[1];
    expect(ch2?.reset).toBe(true);
    expect(ch2?.carry.vars?.['partner.trust']).toBe(40);
    expect(ending(state)).toBe('alone');
    // 第二章自己也改 trust，所以读它不报
    expect(reset.issues).toEqual([]);
  });

  it('清零时读了只在前面的章里改过的开关，检查报警告', () => {
    const { issues } = drama((f) => {
      f.configs.chapters = { carry: 'reset' };
      const dock = flowOf(f, 'dock');
      const ask = dock.nodes.ask as { options: Data[] };
      (ask.options[1] as Data).effects = [{ flag: { name: 'tested', value: true } }];
      const escape = flowOf(f, 'escape');
      escape.nodes.mood = { type: 'branch', cases: [{ when: "flag('tested')", next: 'note' }], else: 'ask' };
    });
    expect(issues.some((i) => i.includes("开关 tested只在第一章 接头里改过"))).toBe(true);
  });

  it('跨章跳转：跳过一章、跳回前面、进中间小节、调用别的章，检查报错', () => {
    const { issues } = drama((f) => {
      (f.manifest as Data).chapters = [
        ...((f.manifest as Data).chapters as Data[]),
        { id: 'ch3', title: '尾声', sections: ['tail'] },
      ];
      f.flows.push({
        file: 'tail.yaml',
        values: [{ id: 'tail', owner: 'common', kind: 'section', title: '尾声', start: 'n1', nodes: { n1: { type: 'end' } } }],
      });
      const dock = flowOf(f, 'dock');
      dock.nodes.go = { type: 'jump', to: 'tail' };
      const escape = flowOf(f, 'escape');
      escape.nodes.leave = { type: 'jump', to: 'memory' };
      escape.nodes.back = { type: 'jump', to: 'tail' };
      const memory = flowOf(f, 'memory');
      memory.nodes.next = { type: 'jump', to: 'rescue' };
      const rescue = flowOf(f, 'rescue');
      rescue.nodes.over = { type: 'call', flow: 'tail', next: 'end' };
    });
    expect(issues.some((i) => i.includes('跳过了第二章 撤离'))).toBe(true);
    expect(issues.some((i) => i.includes('跳回了前面的第一章 接头'))).toBe(true);
    expect(issues.some((i) => i.includes('只能进入第二章 撤离的开头节，rescue 是第二节'))).toBe(true);
    expect(issues.some((i) => i.includes('不能调用别的章的节 tail'))).toBe(true);
  });

  it('开局必须是第一章的开头小节', () => {
    const { issues } = drama((f) => {
      (f.manifest as Data).entry = 'memory';
    });
    expect(issues.some((i) => i.includes('开局剧情图应当是第一章 接头的开头节 dock'))).toBe(true);
  });
});

describe('章节菜单的记录', () => {
  const { project } = drama();
  if (!project) throw new Error('模板无法编译');

  it('进章就解锁并换上新的进章记录，走完记下来；已解锁的不会再锁上', () => {
    const full = absorb(EMPTY_PROGRESS, play(project, [0, 0]).commands);
    expect(full.unlocked).toEqual(['ch1', 'ch2']);
    expect(full.cleared).toEqual(['ch1', 'ch2']);
    expect(full.carries.ch2?.vars?.['partner.trust']).toBe(65);
    // 从第一章重玩、换了选择：第二章的记录换成新的
    const again = absorb(full, play(project, [1, 0]).commands);
    expect(again.carries.ch2?.vars?.['partner.trust']).toBe(40);
    // 中途坏结局：什么都不会锁回去
    expect(absorb(again, play(project, [2]).commands).unlocked).toEqual(['ch1', 'ch2']);
  });

  it('存坏了的记录能还原成空的', () => {
    expect(parseProgress('乱写')).toEqual(EMPTY_PROGRESS);
    expect(parseProgress({ unlocked: ['ch1', 3, null], carries: { ch2: 1 }, explored: { options: { 'a/b': [1, 'x'] } } })).toEqual({
      ...EMPTY_PROGRESS,
      unlocked: ['ch1', '3'],
      carries: { ch2: {} },
      explored: { options: { 'a/b': [1] }, ends: [] },
    });
  });
});
