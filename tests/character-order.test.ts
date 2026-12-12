import { describe, expect, it } from 'vitest';
import { CharacterSchema, asRecord, newGame } from '@studio/kernel';
import { buildProject, createFromTemplate, toRawProject } from '@studio/project';
import type { DocValues } from '@studio/project/files';
import { characterRoleLabel, characterWeight, sortCharacters } from '../apps/editor/src/model/character-order.ts';
import {
  characterRefs,
  characters,
  createCharacter,
  editorContext,
  type CharacterRef,
} from '../apps/editor/src/model/project.ts';

const ref = (id: string, role?: string, weight?: number): CharacterRef => ({
  id,
  path: `characters/${id}.yaml`,
  value: { id, name: id, ...(role ? { role } : {}), ...(weight === undefined ? {} : { sortWeight: weight }) },
});

describe('角色分类与展示排序', () => {
  it('先按分类、同类按权重降序；同权重保留原顺序，不修改输入', () => {
    const list = [
      ref('unknown', undefined, 9999),
      ref('extra', 'extra', 1000),
      ref('second', 'protagonist', 20),
      ref('support', 'supporting', 900),
      ref('first', 'protagonist', 30),
      ref('same', 'protagonist', 20),
    ];
    const original = structuredClone(list);
    expect(sortCharacters(list).map((character) => character.id)).toEqual([
      'first',
      'second',
      'same',
      'support',
      'extra',
      'unknown',
    ]);
    expect(list).toEqual(original);
  });

  it('旧角色保持原文件顺序，未分类和权重缺省或无效时容错显示', () => {
    const values: DocValues = {
      'characters/b.yaml': { id: 'b', name: '乙' },
      'characters/a.yaml': { id: 'a', name: '甲' },
    };
    expect(characters(values).map((character) => character.id)).toEqual(['a', 'b']);
    expect(characterRoleLabel({})).toBe('未分类');
    for (const sortWeight of [undefined, -1, 1.5, Infinity, NaN, '10']) expect(characterWeight({ sortWeight })).toBe(0);
    expect(characterRoleLabel({ role: 'invalid' })).toBe('未分类');
    const changed = { ...values, 'characters/b.yaml': { id: 'b', name: '乙', role: 'protagonist', sortWeight: 20 } };
    expect(characters(changed).map((character) => character.id)).toEqual(['b', 'a']);
    expect(characterRefs(changed).map((character) => character.id)).toEqual(['a', 'b']);
  });

  it('新建角色可保存分类和权重，旧格式仍通过结构检查，非法权重被拒绝', () => {
    const ctx = editorContext({}, '', null);
    const created = createCharacter({}, [], ctx, 'lead', '主角甲', { role: 'protagonist', sortWeight: 50 });
    expect(created['characters/lead.yaml']).toEqual({
      id: 'lead',
      name: '主角甲',
      role: 'protagonist',
      sortWeight: 50,
    });
    expect(CharacterSchema.safeParse(created['characters/lead.yaml']).success).toBe(true);
    expect(CharacterSchema.safeParse({ id: 'old', name: '旧角色' }).success).toBe(true);
    for (const sortWeight of [-1, 1.5, Infinity])
      expect(CharacterSchema.safeParse({ id: 'bad', name: '错误', sortWeight }).success).toBe(false);
    expect(CharacterSchema.safeParse({ id: 'bad', name: '错误', role: 'invalid' }).success).toBe(false);
  });

  it('分类和权重不改变引擎中的角色顺序、初始状态与命令', () => {
    const files = createFromTemplate('blank', { id: 'roles', name: '分类测试' });
    files.characters = ['a', 'b', 'c'].map((id) => ({ file: `${id}.yaml`, value: { id, name: id } }));
    const before = buildProject(toRawProject(files));
    files.characters[0]!.value = { ...asRecord(files.characters[0]!.value), role: 'extra', sortWeight: 1000 };
    files.characters[1]!.value = { ...asRecord(files.characters[1]!.value), role: 'protagonist', sortWeight: 50 };
    files.characters[2]!.value = { ...asRecord(files.characters[2]!.value), role: 'supporting', sortWeight: 10 };
    const after = buildProject(toRawProject(files));
    expect(after.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(after.project!.bundle.characters.map((character) => character.id)).toEqual(['a', 'b', 'c']);
    expect(newGame(after.project!, { seed: 99, runId: 'roles' })).toEqual(
      newGame(before.project!, { seed: 99, runId: 'roles' }),
    );
  });
});
