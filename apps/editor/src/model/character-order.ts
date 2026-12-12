/** 角色的展示顺序。只用于编辑器，不改工程文档顺序和运行时角色顺序。 */
import { CHARACTER_ROLES, type CharacterRole } from '@studio/kernel';
import type { CharacterRef, Raw } from './project.ts';

export const CHARACTER_ROLE_LABELS: Record<CharacterRole, string> = {
  protagonist: '主角',
  supporting: '配角',
  extra: '群演',
};
export const CHARACTER_ROLE_OPTIONS = CHARACTER_ROLES.map((value) => ({ value, label: CHARACTER_ROLE_LABELS[value] }));

export function characterRole(character: Raw): CharacterRole | null {
  return CHARACTER_ROLES.find((role) => role === character.role) ?? null;
}

export function characterRoleLabel(character: Raw): string {
  const role = characterRole(character);
  return role ? CHARACTER_ROLE_LABELS[role] : '未分类';
}

export function characterWeight(character: Raw): number {
  return typeof character.sortWeight === 'number' && Number.isInteger(character.sortWeight) && character.sortWeight >= 0
    ? character.sortWeight
    : 0;
}

export function sortCharacters(characters: readonly CharacterRef[]): CharacterRef[] {
  const rank = (character: Raw) => {
    const role = characterRole(character);
    return role ? CHARACTER_ROLES.indexOf(role) : CHARACTER_ROLES.length;
  };
  return characters
    .map((character, index) => ({ character, index }))
    .sort(
      (a, b) =>
        rank(a.character.value) - rank(b.character.value) ||
        characterWeight(b.character.value) - characterWeight(a.character.value) ||
        a.index - b.index,
    )
    .map(({ character }) => character);
}
