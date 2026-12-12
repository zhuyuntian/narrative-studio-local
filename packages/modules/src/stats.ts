/**
 * 模块「角色数值」：给每个角色声明一组带范围的数值（好感、信任、心情……）和性格维度。
 */
import { Id, RangeSchema, type ModuleDef, type VariableDecl } from '@studio/kernel';
import { z } from 'zod';
import { statsData } from './data-editors.ts';

const Config = z
  .object({
    /** 每个角色都有的数值：名字 → 范围 */
    character: z.record(Id, RangeSchema.extend({ label: z.string().optional() }).strict()),
    traits: z
      .array(z.object({ id: Id, label: z.string().optional(), low: z.string(), high: z.string() }).strict())
      .default([]),
    /** 模拟器"专注某角色"时看重哪些数值 */
    focus: z.array(Id).default([]),
  })
  .strict();

const CharacterData = z
  .object({ initial: z.record(Id, z.number()), traits: z.record(Id, z.number()).default({}) })
  .strict();
type CharacterData = z.infer<typeof CharacterData>;

const TRAIT_RANGE = { min: -100, max: 100 };

export const statsModule: ModuleDef = {
  id: 'stats',
  config: () => Config,
  character: () => CharacterData,
  editor: statsData,
  setup(ctx) {
    const config = ctx.config as z.infer<typeof Config>;
    const owners = ctx.characters.flatMap((c) =>
      c.ext.stats ? [{ id: c.id, data: c.ext.stats as CharacterData }] : [],
    );
    const axes = config.traits.map((t) => t.id);
    const variables: VariableDecl[] = owners.flatMap(({ id, data }) => [
      ...Object.entries(config.character).map(([name, range]) => ({
        key: `${id}.${name}`,
        ...range,
        initial: data.initial[name] ?? range.min,
      })),
      ...[...new Set([...axes, ...Object.keys(data.traits)])].map((axis) => ({
        key: `${id}.trait.${axis}`,
        ...TRAIT_RANGE,
        initial: data.traits[axis] ?? 0,
      })),
    ]);

    return {
      variables,
      validate(v) {
        for (const { id, data } of owners) {
          const where = `角色 ${id}`;
          for (const name of Object.keys(config.character)) {
            if (data.initial[name] === undefined) v.add('error', 'character', id, where, `缺少初始数值 ${name}`);
          }
          for (const name of Object.keys(data.initial)) {
            if (!config.character[name])
              v.add('error', 'character', id, where, `初始数值 ${name} 没有在数值模块里声明`);
          }
          for (const axis of Object.keys(data.traits)) {
            if (!axes.includes(axis))
              v.add('warning', 'character', id, where, `性格维度 ${axis} 未在数值模块的 traits 声明`);
          }
        }
        for (const name of config.focus) {
          if (!config.character[name]) v.add('error', 'module', 'stats', '模块 stats', `focus 里的 ${name} 没有声明`);
        }
      },
      sim: {
        scoreEffect(effect, characterId) {
          const add = effect.add as { target: string; value: number } | undefined;
          return add && config.focus.some((n) => add.target === `${characterId}.${n}`) ? add.value : 0;
        },
      },
    };
  },
};
