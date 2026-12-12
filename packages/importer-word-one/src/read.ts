/** 读 word_one 的 content/ 目录。任何结构问题都让导入失败 */
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Issue } from '@studio/kernel';
import { listYaml, readYaml } from '@studio/project';
import type { z } from 'zod';
import type { SourceFiles } from './convert.ts';
import {
  ActivityListSchema,
  AssetListSchema,
  EventListSchema,
  GameConfigSchema,
  HeroineSchema,
} from './source-schema.ts';

export function readSource(dir: string): SourceFiles {
  const issues: Issue[] = [];
  const problems: string[] = [];

  const read = <S extends z.ZodTypeAny>(abs: string, schema: S, empty?: unknown): z.output<S> | undefined => {
    const f = readYaml(abs, dir, issues);
    if (!f) return undefined;
    const r = schema.safeParse(f.data ?? empty);
    if (r.success) return r.data as z.output<S>;
    for (const i of r.error.issues) problems.push(`${f.rel}：${i.path.join('.')} ${i.message}`);
    return undefined;
  };
  const under = (sub: string) => {
    const root = join(dir, sub);
    return listYaml(root).map((abs) => ({ abs, file: relative(root, abs).replace(/\\/g, '/') }));
  };
  const optionalList = <S extends z.ZodTypeAny>(name: string, schema: S): z.output<S> =>
    (existsSync(join(dir, name)) ? read(join(dir, name), schema, []) : schema.parse([])) as z.output<S>;

  const gamePath = join(dir, 'game.yaml');
  if (!existsSync(gamePath)) throw new Error(`缺少 game.yaml（${dir}）`);
  const game = read(gamePath, GameConfigSchema);
  const heroines = under('heroines').map(({ abs, file }) => ({ file, value: read(abs, HeroineSchema) }));
  const events = under('events').map(({ abs, file }) => ({ file, values: read(abs, EventListSchema, []) }));
  const activities = optionalList('activities.yaml', ActivityListSchema);
  const assets = optionalList('assets.yaml', AssetListSchema);

  problems.push(...issues.map((i) => `${i.loc?.file ?? i.where}：${i.message}`));
  if (problems.length) throw new Error(`源内容有问题，未导入：\n${problems.join('\n')}`);
  return { game, heroines, events, activities, assets } as SourceFiles;
}
