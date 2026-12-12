/**
 * M0 验收：同样的种子和动作，新旧引擎每一步结果相同；模拟报告相同。
 * 需要同级目录有 word_one 仓库（或设置 WORD_ONE_DIR）；找不到时跳过并说明原因。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convert, readSource } from '@studio/importer-word-one';
import { newGame, step, type Action, type Project, type StepResult } from '@studio/kernel';
import { buildProject, loadProject, toRawProject, writeProject } from '@studio/project';
import { runSim } from '@studio/sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compile, storyFiles } from '../fixtures/build.ts';
import { storyWith, type Raw } from '../fixtures/story.ts';
import { BASELINE_DIR, baselineUnavailable, loadOldEngine, type OldEngine, type OldResult } from './baseline.ts';
import { canonical, fromNew, fromOld } from './old-shape.ts';

const unavailable = baselineUnavailable();
if (unavailable) console.warn(`跳过一致性测试：${unavailable}`);

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 0x1_0000_0000;
  };
}

function randomAction(r: OldResult, rand: () => number): Action {
  const p = r.state.pending;
  const one = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)] as T;
  if (p?.kind === 'choice') return { t: 'choose', index: one(p.visible ?? []) };
  if (p?.kind === 'schedule') {
    const companion = rand() < 0.5 && p.companions?.length ? one(p.companions) : undefined;
    return { t: 'schedule', activity: one(p.activities ?? []), ...(companion ? { companion } : {}) };
  }
  return rand() < 0.1 ? { t: 'skip' } : { t: 'advance' };
}

interface Coverage {
  steps: number;
  finished: number;
  commands: Set<string>;
  diagnostics: Set<string>;
}

/** 长时间的同步循环里让出事件循环，否则测试进程与主进程的通信会超时 */
const breathe = () => new Promise<void>((r) => setImmediate(r));

/** 两个引擎走同一条路线，逐步比较状态、命令和诊断 */
async function lockstep(old: OldEngine, content: unknown, project: Project, seeds: number, maxSteps: number): Promise<Coverage> {
  const seen: Coverage = { steps: 0, finished: 0, commands: new Set(), diagnostics: new Set() };
  for (let seed = 1; seed <= seeds; seed++) {
    if (seed % 10 === 0) await breathe();
    const opts = { seed: seed * 2654435761, runId: `c-${seed}` };
    const rand = lcg(seed);
    let a: OldResult = old.newGame(content, opts);
    let b: StepResult = newGame(project, opts);
    const trail: Action[] = [];
    for (let i = 0; ; i++) {
      const left = fromOld(a);
      const right = fromNew(project, b);
      if (canonical(left) !== canonical(right)) {
        expect(right, `种子 ${seed}，第 ${i} 步，动作 ${JSON.stringify(trail.slice(-5))}`).toEqual(left);
      }
      seen.steps++;
      for (const c of b.commands) seen.commands.add(c.t);
      for (const d of b.diagnostics) seen.diagnostics.add(d.code);
      if (a.state.pending?.kind === 'finished') {
        seen.finished++;
        break;
      }
      if (i >= maxSteps) break;
      const action = randomAction(a, rand);
      trail.push(action);
      a = old.step(content, a.state, action);
      b = step(project, b.state, action);
    }
  }
  return seen;
}

async function compareSim(old: OldEngine, content: unknown, project: Project, runs: number) {
  for (const seed of [1, 90210]) {
    await breathe();
    const a = old.runSim(content, { runs, seed, maxDay: 60, maxActions: 50_000 });
    await breathe();
    const b = runSim(project, { runs, seed, maxStamp: 60, maxActions: 50_000 });
    const counts = (d: Record<string, { count: number }>) =>
      Object.fromEntries(Object.entries(d).map(([k, x]) => [k, x.count]));
    expect({
      runs: b.runs,
      finished: b.finished,
      stuck: b.stuck,
      errors: b.errors,
      policies: b.policies,
      endings: b.outcomes,
      epilogues: b.commonOutcomes,
      finaleDay: b.closeStamp,
      girlfriendAtFinale: b.atClose.holder ?? {},
      eventCounts: b.flowCounts,
      neverFired: b.neverFired,
      endingsNeverReached: b.outcomesNeverReached,
      diagnostics: counts(b.diagnostics),
      stuckSamples: b.stuckSamples.map((s) => ({
        policy: s.policy,
        seed: s.seed,
        day: s.stamp,
        girlfriend: (s.state.modules.exclusive as { holder: string | null }).holder,
        lastEvent: s.lastFlow,
      })),
    }).toEqual({
      runs: a.runs,
      finished: a.finished,
      stuck: a.stuck,
      errors: a.errors,
      policies: a.policies,
      endings: a.endings,
      epilogues: a.epilogues,
      finaleDay: a.finaleDay,
      girlfriendAtFinale: a.girlfriendAtFinale,
      eventCounts: a.eventCounts,
      neverFired: a.neverFired,
      endingsNeverReached: a.endingsNeverReached,
      diagnostics: counts(a.diagnostics),
      stuckSamples: a.stuckSamples.map(({ policy, seed: s, day, girlfriend, lastEvent }) => ({
        policy,
        seed: s,
        day,
        girlfriend,
        lastEvent,
      })),
    });
  }
}

describe.skipIf(unavailable !== null)('与 word_one 旧引擎一致', () => {
  let old: OldEngine;
  let tmp: string;
  beforeAll(async () => {
    old = await loadOldEngine();
    tmp = mkdtempSync(join(tmpdir(), 'studio-consistency-'));
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('对照：只改一处数值，逐步比较就能发现', async () => {
    const content = old.prepare(old.parseBundle(storyWith()));
    const altered = compile(storyFiles(storyWith((raw) => (raw.activities[0].effects[0].add.value = 16))));
    await expect(lockstep(old, content, altered, 20, 600)).rejects.toThrow(/种子/);
  });

  describe('《青梧公寓》真实内容（经导入器写盘再加载）', () => {
    let content: unknown;
    let project: Project;
    let issueCounts: { old: Record<string, number>; new: Record<string, number> };
    beforeAll(() => {
      const dir = join(BASELINE_DIR, 'content');
      const loaded = old.loadContent(dir);
      content = old.prepare(loaded.bundle);
      const out = join(tmp, 'qingwu');
      writeProject(out, convert(readSource(dir), { id: 'qingwu', name: '青梧公寓' }).files);
      const built = loadProject(out);
      if (!built.project) throw new Error(JSON.stringify(built.issues));
      project = built.project;
      const count = (issues: { severity: string }[]) => ({
        error: issues.filter((i) => i.severity === 'error').length,
        warning: issues.filter((i) => i.severity === 'warning').length,
      });
      issueCounts = { old: count(loaded.issues), new: count(built.issues) };
    });

    it('两边校验结果数量相同且没有错误', () => {
      expect(issueCounts.new).toEqual(issueCounts.old);
      expect(issueCounts.new.error).toBe(0);
    });

    it('500 个随机周目逐步一致', async () => {
      const seen = await lockstep(old, content, project, 500, 3000);
      console.log(`真实内容：比较 ${seen.steps} 步，${seen.finished} 局走到结束`);
      expect(seen.finished).toBeGreaterThan(450);
    });

    it('模拟报告一致', () => compareSim(old, content, project, 1500));
  });

  const variants: [string, (raw: Raw) => void][] = [
    ['原样', () => {}],
    [
      '到达天数上限进入终局',
      (raw) => {
        raw.game.calendar.endDay = 4;
        raw.events = (raw.events as Raw[]).filter((e) => !['finale', 'runaway', 'b_locked'].includes(e.id));
      },
    ],
    [
      '心情不回落、结局缺场景',
      (raw) => {
        delete raw.game.stats.mood.dailyDecayTo;
        raw.events = (raw.events as Raw[]).filter((e) => e.id !== 'scene_a_miss');
      },
    ],
  ];

  describe.each(variants)('测试故事：%s', (_name, mutate) => {
    let content: unknown;
    let project: Project;
    beforeAll(() => {
      const raw = storyWith(mutate);
      content = old.prepare(old.parseBundle(raw));
      // 故意缺场景的变体过不了校验，直接编译
      project = _name === '心情不回落、结局缺场景' ? compileUnchecked(raw) : compile(storyFiles(raw));
    });

    it('800 个随机周目逐步一致', async () => {
      const seen = await lockstep(old, content, project, 800, 600);
      console.log(`${_name}：比较 ${seen.steps} 步，命令 ${seen.commands.size} 种，诊断 ${[...seen.diagnostics].join(' ')}`);
      expect(seen.finished).toBeGreaterThan(700);
    });

    it('模拟报告一致', () => compareSim(old, content, project, 900));
  });
});

function compileUnchecked(raw: Raw): Project {
  const { project } = buildProject(toRawProject(storyFiles(raw)));
  if (!project) throw new Error('无法编译');
  return project;
}
