/**
 * 基准：从 word_one 仓库的固定提交提取旧引擎与内容到 .baseline/（不进 git）。
 * 只读源仓库的对象库，不受它工作区里未提交改动的影响。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from '@studio/project';

export const BASELINE_COMMIT = 'aa748de';
const SOURCE = resolve(REPO_ROOT, process.env.WORD_ONE_DIR ?? '../word_one');
export const BASELINE_DIR = join(REPO_ROOT, '.baseline', 'word_one');
const PATHS = [
  'packages/core/src',
  'packages/content-schema/src',
  'packages/sim/src',
  'packages/content-tools/src/load.ts',
  'content',
];

const git = (...args: string[]) =>
  execFileSync('git', ['-C', SOURCE, '-c', 'core.quotepath=false', ...args], { maxBuffer: 64 * 1024 * 1024 });

export function baselineUnavailable(): string | null {
  if (!existsSync(SOURCE)) return `找不到 word_one 仓库（${SOURCE}）；可用环境变量 WORD_ONE_DIR 指定`;
  try {
    git('cat-file', '-e', `${BASELINE_COMMIT}^{commit}`);
    return null;
  } catch {
    return `${SOURCE} 里没有基准提交 ${BASELINE_COMMIT}`;
  }
}

export function extractBaseline(): string {
  const marker = join(BASELINE_DIR, '.commit');
  if (existsSync(marker) && readFileSync(marker, 'utf8') === BASELINE_COMMIT) return BASELINE_DIR;
  rmSync(BASELINE_DIR, { recursive: true, force: true });
  const files = git('ls-tree', '-r', '--name-only', BASELINE_COMMIT, '--', ...PATHS).toString('utf8').split('\n');
  for (const file of files.filter(Boolean)) {
    const out = join(BASELINE_DIR, file);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, git('show', `${BASELINE_COMMIT}:${file}`));
  }
  writeFileSync(marker, BASELINE_COMMIT);
  return BASELINE_DIR;
}

// ---------- 旧引擎里测试用到的部分 ----------
export interface OldState {
  pending: null | { kind: string; visible?: number[]; activities?: string[]; companions?: string[] };
}
export interface OldResult {
  state: OldState;
  commands: unknown[];
  diagnostics: { code: string; eventId?: string; nodeId?: string }[];
}
export interface OldSimReport {
  runs: number;
  finished: number;
  stuck: number;
  errors: number;
  policies: unknown;
  endings: unknown;
  epilogues: unknown;
  finaleDay: unknown;
  girlfriendAtFinale: unknown;
  eventCounts: unknown;
  neverFired: string[];
  endingsNeverReached: string[];
  diagnostics: Record<string, { count: number }>;
  stuckSamples: { policy: string; seed: number; day: number; girlfriend: string | null; lastEvent: string | null }[];
}
export interface OldEngine {
  prepare(bundle: unknown): unknown;
  newGame(content: unknown, opts: { seed: number; runId: string }): OldResult;
  step(content: unknown, state: OldState, action: unknown): OldResult;
  runSim(content: unknown, opts: { runs: number; seed: number; maxDay: number; maxActions: number }): OldSimReport;
  loadContent(dir: string): { bundle: unknown; issues: { severity: string }[] };
  parseBundle(raw: Record<string, unknown>): unknown;
}

export async function loadOldEngine(): Promise<OldEngine> {
  const root = extractBaseline();
  const load = (p: string) => import(/* @vite-ignore */ pathToFileURL(join(root, 'packages', p)).href);
  const [core, sim, tools, schema] = await Promise.all([
    load('core/src/index.ts'),
    load('sim/src/index.ts'),
    load('content-tools/src/load.ts'),
    load('content-schema/src/index.ts'),
  ]);
  return {
    prepare: core.prepareContent,
    newGame: core.newGame,
    step: core.step,
    runSim: sim.runSim,
    loadContent: tools.loadContent,
    parseBundle: (raw) => ({
      game: schema.GameConfigSchema.parse(raw.game),
      heroines: (raw.heroines as unknown[]).map((h) => schema.HeroineSchema.parse(h)),
      events: (raw.events as unknown[]).map((e) => schema.EventSchema.parse(e)),
      activities: (raw.activities as unknown[]).map((a) => schema.ActivitySchema.parse(a)),
      assets: (raw.assets as unknown[]).map((a) => schema.AssetSchema.parse(a)),
    }),
  };
}
