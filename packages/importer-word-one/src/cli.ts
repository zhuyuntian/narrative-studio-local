/**
 * pnpm import:word-one [--from ../word_one/content] [--out .work/qingwu] [--id qingwu] [--name 青梧公寓] [--force]
 *                      [--media ../word_one/assets]
 * 把 word_one 的内容导入成工程文件夹，并立即校验。只读源目录。
 * 给了 --media 时，把素材清单引用到的文件复制进工程的 media/（保留原来的子目录），素材路径改成 media/ 开头，
 * 编辑器才能预览和试玩。
 * 源目录里有 SCRIPT_READABLE.md 时，按其中的小标题给剧情图配标题（见 titles.ts）。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { formatIssue, hasErrors, loadProject, parseArgs, REPO_ROOT, writeProject } from '@studio/project';
import { importableSegments } from '@studio/project/files';
import { convert } from './convert.ts';
import { readSource } from './read.ts';
import { applyTitles, titlesFromScript } from './titles.ts';

const args = parseArgs(process.argv.slice(2));
const from = resolve(REPO_ROOT, args.value('--from') ?? '../word_one/content');
const out = resolve(REPO_ROOT, args.value('--out') ?? '.work/qingwu');

try {
  const { files, notes } = convert(readSource(from), {
    id: args.value('--id') ?? 'qingwu',
    name: args.value('--name') ?? '青梧公寓',
  });
  // 剧情图标题取自同目录的通读剧本（有就用）
  const script = join(from, 'SCRIPT_READABLE.md');
  let titled = 0;
  if (existsSync(script)) {
    const all = files.flows.flatMap((f) => f.values as Record<string, unknown>[]);
    const titles = titlesFromScript(
      readFileSync(script, 'utf8'),
      all.map((f) => String(f.id)),
      all,
    );
    titled = applyTitles(files, titles);
  }
  const media = args.value('--media');
  const copies: [string, string][] = [];
  if (media) {
    const base = resolve(REPO_ROOT, media);
    files.assets = files.assets.map((item) => {
      const a = item as Record<string, unknown>;
      const file = typeof a.file === 'string' ? a.file : '';
      const target = `media/${file}`;
      if (!file || !importableSegments(target)) return item;
      const source = join(base, file);
      if (!existsSync(source)) {
        notes.push(`素材文件不存在，未复制：${file}`);
        return item;
      }
      copies.push([source, join(out, target)]);
      return { ...a, file: target };
    });
  }
  writeProject(out, files, { force: args.flag('--force') });
  for (const [source, target] of copies) {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  console.log(`已导入：${from}\n     → ${out}`);
  if (titled) console.log(`从 SCRIPT_READABLE.md 取了 ${titled} 张剧情图的标题，其余在编辑器里补`);
  if (copies.length) console.log(`复制素材文件 ${copies.length} 个到 media/`);
  for (const n of notes) console.log(`[注意] ${n}`);
  const { project, issues } = loadProject(out);
  for (const i of issues) console.log(formatIssue(i));
  const errors = issues.filter((i) => i.severity === 'error').length;
  console.log(`\n校验：错误 ${errors} 条，警告 ${issues.length - errors} 条`);
  if (project)
    console.log(`角色 ${project.characters.length}，剧情图 ${project.flows.length}，素材 ${project.assetIds.size}`);
  process.exitCode = !project || hasErrors(issues) ? 1 : 0;
} catch (e) {
  console.log((e as Error).message);
  process.exitCode = 1;
}
