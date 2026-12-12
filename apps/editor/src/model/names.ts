/**
 * 显示名：时段、关系阶段、数值、全局变量、事件分类、角色、剧情图在界面上的中文名。
 * 都来自工程自己的设置（日历 slotNames、关系阶段 stageNames、数值与变量的 label、事件分类的 label），
 * 没填的显示标识。
 */
import { asList, asRecord, asText } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { kindName } from '../labels.ts';
import { characters, configPath, enabledIds, flowLabel, flowRefs, manifestOf } from './project.ts';

export interface Names {
  slots: string[];
  slot(id: string): string;
  stages: string[];
  stage(id: string): string;
  /** 角色数值（affection …） */
  stats: string[];
  stat(id: string): string;
  /** 全局变量（player.energy …） */
  variable(path: string): string;
  kind(id: string): string;
  flag(id: string, who?: string): string;
  group(id: string): string;
  characterIds: string[];
  character(id: string): string;
  flow(id: string): string;
  /** 唯一恋人模块的变量名（如 girlfriend）；没启用时为 null */
  partnerVar: string | null;
  /** 恋人的叫法：唯一恋人那个阶段的显示名，如"女朋友" */
  partnerWord: string;
  /** 变量路径的说法："lin.trust" → "林晚的信任"，"player.energy" → "精力" */
  path(parts: readonly string[], owner?: string): string;
}

const configOf = (values: DocValues, id: string) => asRecord(values[configPath(values, id)]);

export function namesOf(values: DocValues): Names {
  const calendar = configOf(values, 'calendar');
  const slotNames = asRecord(calendar.slotNames);
  const relations = configOf(values, 'relations');
  const stageNames = asRecord(relations.stageNames);
  const statDefs = asRecord(configOf(values, 'stats').character);
  const traits = asList(configOf(values, 'stats').traits).map(asRecord);
  const kinds = asRecord(configOf(values, 'pool').kinds);
  const variables = asRecord(manifestOf(values).variables);
  const people = characters(values);
  const flows = new Map(flowRefs(values).map((f) => [f.id, flowLabel(f.flow, f.id)]));
  const exclusive = configOf(values, 'exclusive');
  const partnerVar = enabledIds(values).includes('exclusive') ? asText(exclusive.variable) || 'partner' : null;
  const partnerStage = asText(exclusive.stage);
  const partnerWord = asText(stageNames[partnerStage]) || '恋人';

  const stat = (id: string) => {
    const label = asText(asRecord(statDefs[id]).label);
    if (label) return label;
    const tid = id.startsWith('trait.') ? id.slice('trait.'.length) : id;
    const trait = traits.find((t) => asText(t.id) === tid);
    return trait ? asText(trait.label) || `${asText(trait.low)}—${asText(trait.high)}` : id;
  };
  const character = (id: string) => (id === 'common' ? '通用' : (people.find((c) => c.id === id)?.name ?? id));
  const variable = (path: string) => asText(asRecord(variables[path]).label) || path;

  return {
    slots: asList(calendar.slots).map(asText),
    slot: (id) => asText(slotNames[id]) || id,
    stages: asList(relations.stages).map(asText),
    stage: (id) => asText(stageNames[id]) || id,
    stats: Object.keys(statDefs),
    stat,
    variable,
    kind: (id) =>
      asText(asRecord(manifestOf(values).kindNames)[id]) || asText(asRecord(kinds[id]).label) || kindName(id),
    flag: (id, who) => asText(asRecord(manifestOf(values).flagNames)[who ? `${who}.${id}` : id]) || id,
    group: (id) => asText(asRecord(configOf(values, 'pool').groupNames)[id]) || id,
    characterIds: people.map((c) => c.id),
    character,
    flow: (id) => flows.get(id) || id,
    partnerVar,
    partnerWord,
    path(parts, owner) {
      const [head = '', ...rest] = parts;
      if (variables[parts.join('.')] !== undefined) return variable(parts.join('.'));
      if (people.some((c) => c.id === head) && rest.length) {
        return `${character(head)}的${rest[0] === 'stage' ? '关系阶段' : stat(rest.join('.'))}`;
      }
      // 角色自己的条件里可以省掉角色名
      if (owner && people.some((c) => c.id === owner) && parts.length === 1) {
        return `${character(owner)}的${head === 'stage' ? '关系阶段' : stat(head)}`;
      }
      if (head === 'day' && parts.length === 1) return '天数';
      return parts.join('.');
    },
  };
}
