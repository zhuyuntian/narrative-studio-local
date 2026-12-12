/**
 * pnpm project:check <工程目录> [--no-warnings] [--json]
 * 校验工程；有错误时退出码为 1。
 */
import { resolve } from 'node:path';
import { parseArgs } from './cli-args.ts';
import { formatIssue, hasErrors } from './build.ts';
import { loadProject } from './load.ts';

const args = parseArgs(process.argv.slice(2));
const dir = args.positional([]);
if (!dir) {
  console.log('用法：pnpm project:check <工程目录> [--no-warnings] [--json]');
  process.exit(1);
}
const { project, issues } = loadProject(resolve(dir));
const errors = issues.filter((i) => i.severity === 'error');
const warnings = issues.filter((i) => i.severity === 'warning');

if (args.flag('--json')) {
  console.log(JSON.stringify({ errors, warnings }, null, 2));
} else {
  if (project) {
    const { manifest } = project.bundle;
    console.log(`工程检查：${manifest.name}（版本 ${manifest.version}）`);
    console.log(`  模块 ${manifest.modules.join(', ') || '无'}`);
    console.log(`  角色 ${project.characters.length}，剧情图 ${project.flows.length}，素材 ${project.assetIds.size}`);
  }
  for (const i of args.flag('--no-warnings') ? errors : [...errors, ...warnings]) console.log(formatIssue(i));
  console.log(`\n结果：错误 ${errors.length} 条，警告 ${warnings.length} 条`);
}
process.exitCode = hasErrors(issues) || !project ? 1 : 0;
