/** 从工程文件夹加载：解析、编译、校验 */
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Issue, ModuleDef, RawItem, RawProject } from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { buildProject, type LoadResult } from './build.ts';
import { listYaml, readYaml, type YamlFile } from './yaml.ts';

export function readProjectDir(dir: string, issues: Issue[]): RawProject | null {
  const read = (abs: string) => readYaml(abs, dir, issues);
  const manifestPath = join(dir, 'project.yaml');
  if (!existsSync(manifestPath)) {
    issues.push({ severity: 'error', where: 'project.yaml', message: `缺少 project.yaml（${dir}）` });
    return null;
  }
  const manifest = read(manifestPath);
  if (!manifest) return null;

  const listOf = (f: YamlFile): RawItem[] => {
    if (f.data == null) return [];
    if (!Array.isArray(f.data)) {
      issues.push({ severity: 'error', where: f.rel, message: '文件顶层应为列表（每项以 "- " 开头）', loc: { file: f.rel, line: 1 } });
      return [];
    }
    return f.data.map((_, i) => f.item([i]));
  };
  const each = <T>(paths: string[], pick: (f: YamlFile, abs: string) => T[]): T[] =>
    paths.flatMap((abs) => {
      const f = read(abs);
      return f ? pick(f, abs) : [];
    });

  const assets = join(dir, 'assets.yaml');
  return {
    manifest: manifest.item([]),
    configs: Object.fromEntries(
      each(listYaml(join(dir, 'modules')), (f, abs) => [[basename(abs).replace(/\.ya?ml$/, ''), f.item([])] as const]),
    ),
    characters: each(listYaml(join(dir, 'characters')), (f) => [f.item([])]),
    flows: each(listYaml(join(dir, 'flows')), listOf),
    assets: existsSync(assets) ? each([assets], listOf) : [],
  };
}

export function loadProject(dir: string, registry: readonly ModuleDef[] = standardModules): LoadResult {
  const issues: Issue[] = [];
  const raw = readProjectDir(dir, issues);
  if (!raw) return { project: null, issues };
  const built = buildProject(raw, registry);
  return { project: built.project, issues: [...issues, ...built.issues] };
}
