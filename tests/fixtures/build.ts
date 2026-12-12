import { convert, sourceSchema as s } from '@studio/importer-word-one';
import type { Project } from '@studio/kernel';
import { buildProject, toRawProject, type ProjectFiles } from '@studio/project';
import type { Raw } from './story.ts';

export function storyFiles(raw: Raw): ProjectFiles {
  return convert(
    {
      game: s.GameConfigSchema.parse(raw.game),
      heroines: (raw.heroines as Raw[]).map((h) => ({ file: `${h.id}.yaml`, value: s.HeroineSchema.parse(h) })),
      events: [{ file: 'all.yaml', values: s.EventListSchema.parse(raw.events) }],
      activities: s.ActivityListSchema.parse(raw.activities),
      assets: s.AssetListSchema.parse(raw.assets),
    },
    { id: 'story', name: '测试故事' },
  ).files;
}

export function compile(files: ProjectFiles): Project {
  const { project, issues } = buildProject(toRawProject(files));
  const errors = issues.filter((i) => i.severity === 'error');
  if (!project || errors.length) throw new Error(errors.map((i) => `${i.where}：${i.message}`).join('\n'));
  return project;
}
