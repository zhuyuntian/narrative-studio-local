/**
 * pnpm project:sim <工程目录> [--runs 1000] [--seed 1] [--max-day 60] [--json]
 * 批量模拟跑局。完整报告写入 sim-reports/latest.json。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runSim } from '@studio/sim';
import { parseArgs, REPO_ROOT } from './cli-args.ts';
import { formatIssue, hasErrors } from './build.ts';
import { loadProject } from './load.ts';

const args = parseArgs(process.argv.slice(2));
const dir = args.positional(['--runs', '--seed', '--max-day']);
if (!dir) {
  console.log('用法：pnpm project:sim <工程目录> [--runs 1000] [--seed 1] [--max-day 60] [--json]');
  process.exit(1);
}
const { project, issues } = loadProject(resolve(dir));
if (!project || hasErrors(issues)) {
  for (const i of issues.filter((x) => x.severity === 'error')) console.log(formatIssue(i));
  console.log('\n工程有错误，无法模拟。');
  process.exit(1);
}
const t0 = performance.now();
const r = runSim(project, {
  runs: args.number('--runs', 1000),
  seed: args.number('--seed', 1),
  maxStamp: args.number('--max-day', 60),
  maxActions: 50_000,
});
const ms = Math.round(performance.now() - t0);

const outDir = join(REPO_ROOT, 'sim-reports');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'latest.json'), JSON.stringify(r, null, 2), 'utf8');
if (args.flag('--json')) console.log(JSON.stringify(r, null, 2));
else {
  const name = (id: string) => project.characterById.get(id)?.name ?? id;
  console.log(`模拟 ${r.runs} 局，用时 ${ms} ms`);
  console.log(`  正常结束 ${r.finished}  卡住 ${r.stuck}  出错 ${r.errors}`);
  if (r.closeStamp) console.log(`  进入终局的时间：最早 ${r.closeStamp.min}，平均 ${r.closeStamp.avg}，最晚 ${r.closeStamp.max}`);
  console.log('\n结局分布：');
  for (const [id, m] of Object.entries(r.outcomes)) {
    const total = Object.values(m).reduce((a, b) => a + b, 0) || 1;
    const parts = Object.entries(m)
      .sort((a, b) => b[1] - a[1])
      .map(([e, n]) => `${e} ${((n / total) * 100).toFixed(0)}%`);
    console.log(`  ${name(id)}：${parts.join('，') || '—'}`);
  }
  const common = Object.entries(r.commonOutcomes).sort((a, b) => b[1] - a[1]);
  if (common.length) {
    console.log(`  通用结局：${common.map(([e, n]) => `${e} ${((n / (r.finished || 1)) * 100).toFixed(0)}%`).join('，')}`);
  }
  const fails = Object.entries(r.failEnds).sort((a, b) => b[1] - a[1]);
  if (fails.length) console.log(`  坏结局（回到选择接着跑）：${fails.map(([k, n]) => `${k} ×${n}`).join('，')}`);
  const timeouts = Object.entries(r.timeouts).sort((a, b) => b[1] - a[1]);
  if (timeouts.length) console.log(`  限时选择超时：${timeouts.map(([k, n]) => `${k} ×${n}`).join('，')}`);
  if (r.outcomesNeverReached.length) console.log(`\n从未达到的结局：${r.outcomesNeverReached.join(', ')}`);
  if (r.neverFired.length) console.log(`从未触发的剧情图（${r.neverFired.length}）：${r.neverFired.join(', ')}`);
  for (const [code, d] of Object.entries(r.diagnostics)) console.log(`诊断 ${code} ×${d.count}  例：${d.samples[0] ?? ''}`);
  for (const e of r.errorSamples.slice(0, 10)) console.log(`出错：策略 ${e.policy} 种子 ${e.seed}：${e.message}`);
  console.log('\n完整报告：sim-reports/latest.json');
}
process.exitCode = r.stuck || r.errors ? 1 : 0;
