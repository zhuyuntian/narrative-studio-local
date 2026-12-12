/** 把工程写成文件夹 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { stringify } from 'yaml';
import type { ProjectFiles } from './files.ts';

const OWNED = ['project.yaml', 'modules', 'characters', 'flows', 'assets.yaml'];

/**
 * 目标目录必须为空或不存在；force 为 true 时可覆盖已有工程，
 * 只删除工程自己的文件与子目录，其他内容保留。
 */
export function writeProject(dir: string, files: ProjectFiles, opts: { force?: boolean } = {}): void {
  const root = resolve(dir);
  if (existsSync(root) && readdirSync(root).length) {
    if (!existsSync(join(root, 'project.yaml'))) throw new Error(`目标目录非空且不是工程文件夹，不写入：${root}`);
    if (!opts.force) throw new Error(`目标目录已有工程，加 --force 才覆盖：${root}`);
    for (const name of OWNED) rmSync(join(root, name), { recursive: true, force: true });
  }
  const put = (rel: string, value: unknown) => {
    const path = resolve(root, rel);
    if (!path.startsWith(root + sep)) throw new Error(`路径越界：${rel}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, stringify(value, { lineWidth: 0 }), 'utf8');
  };
  put('project.yaml', files.manifest);
  for (const [id, config] of Object.entries(files.configs)) put(`modules/${id}.yaml`, config);
  for (const c of files.characters) put(`characters/${c.file}`, c.value);
  for (const f of files.flows) put(`flows/${f.file}`, f.values);
  put('assets.yaml', files.assets);
}
