import { describe, expect, it } from 'vitest';
import { asRecord, assetName, newGame, parseExpr, stepSummary } from '@studio/kernel';
import { buildProject, createFromTemplate, toRawProject } from '@studio/project';
import type { DocValues } from '@studio/project/files';
import {
  applyReturned,
  assetLabel,
  assetUsage,
  matchReturned,
  needRows,
  updateAsset,
} from '../apps/editor/src/model/assets.ts';
import { conditionText, parseCondition, serializeCondition } from '../apps/editor/src/model/condition.ts';
import { namesOf } from '../apps/editor/src/model/names.ts';
import { editorContext } from '../apps/editor/src/model/project.ts';

describe('显示名称与唯一标识分离', () => {
  const docs: DocValues = {
    'project.yaml': { id: 'p', name: '测试' },
    'assets.yaml': [
      { id: 'room', name: '雨夜码头', type: 'bg', file: 'media/room.jpg', status: 'placeholder' },
      { id: 'other', name: '雨夜码头', type: 'bg', file: 'media/other.jpg', status: 'placeholder' },
    ],
    'flows/a.yaml': [
      {
        id: 'a',
        title: '开场',
        nodes: { n1: { type: 'scene', title: 'other', steps: [{ bg: 'room' }, { narration: 'other' }] } },
      },
    ],
  };

  it('素材重命名保留标识、路径和引用；允许同名但不同标识', () => {
    const asset = asRecord((docs['assets.yaml'] as unknown[])[0]);
    const changed = { ...docs, ...updateAsset(docs, 0, { ...asset, name: '新的码头名称' }) };
    const ctx = editorContext(changed, 'a', null);
    expect(ctx.assets.map((a) => a.id)).toEqual(['room', 'other']);
    expect(assetName(ctx, 'room')).toBe('新的码头名称');
    expect(stepSummary({ bg: 'room' }, ctx)).toBe('［背景］新的码头名称');
    expect(assetUsage(changed)).toEqual(assetUsage(docs));
    expect(assetUsage(changed).has('other')).toBe(false);
    expect(asRecord((changed['assets.yaml'] as unknown[])[0]).file).toBe('media/room.jpg');
    expect(assetLabel({ id: 'old' })).toBe('old');
  });

  it('需求清单带名称；批量导回继续按唯一标识匹配并保留名称', () => {
    expect(needRows(docs).map((row) => [row.id, row.name])).toEqual([
      ['room', '雨夜码头'],
      ['other', '雨夜码头'],
    ]);
    const result = matchReturned(docs, ['room.webp', '雨夜码头.jpg']);
    expect(result.unmatched).toEqual(['雨夜码头.jpg']);
    expect(applyReturned(docs, result.matched)['assets.yaml']).toEqual([
      { id: 'room', name: '雨夜码头', type: 'bg', file: 'media/room.webp', status: 'draft' },
      (docs['assets.yaml'] as unknown[])[1],
    ]);
  });

  it('开关、分类、性格维度名称可修改，条件仍存原来的标识', () => {
    const values: DocValues = {
      'project.yaml': { flagNames: { helped: '帮过忙', 'lin.helped': '帮助过林晚' }, kindNames: { story: '主线剧情' } },
      'characters/lin.yaml': { id: 'lin', name: '林晚' },
      'modules/stats.yaml': { traits: [{ id: 'social', label: '社交倾向', low: '内向', high: '外向' }] },
      'modules/pool.yaml': { groupNames: { main: '优先剧情' } },
    };
    const names = namesOf(values);
    expect(names.flag('helped')).toBe('帮过忙');
    expect(names.flag('helped', 'lin')).toBe('帮助过林晚');
    expect(names.kind('story')).toBe('主线剧情');
    expect(names.group('main')).toBe('优先剧情');
    expect(names.stat('trait.social')).toBe('社交倾向');
    const original = "lin.flag('helped')";
    const parsed = parseCondition(original, names)!;
    expect(conditionText(original, names)).toContain('帮助过林晚');
    expect(parseExpr(serializeCondition(parsed, names))).toEqual(parseExpr(original));
  });

  it('可选名称兼容旧工程，新名称不影响运行结果；素材名称不要求唯一', () => {
    const files = createFromTemplate('dating', { id: 'p', name: '测试' });
    files.configs.stats = { ...asRecord(files.configs.stats), traits: [{ id: 'social', low: '内向', high: '外向' }] };
    const before = buildProject(toRawProject(files));
    expect(before.project).not.toBeNull();
    files.manifest = { ...asRecord(files.manifest), flagNames: { route: '选择路线' }, kindNames: { main: '主线' } };
    files.configs.pool = { ...asRecord(files.configs.pool), groupNames: { story: '优先剧情' } };
    const stats = asRecord(files.configs.stats);
    files.configs.stats = { ...stats, traits: [{ id: 'social', label: '社交倾向', low: '内向', high: '外向' }] };
    files.assets.push(
      { id: 'photo_a', name: '照片', type: 'portrait', file: 'media/a.png', status: 'placeholder' },
      { id: 'photo_b', name: '照片', type: 'portrait', file: 'media/b.png', status: 'placeholder' },
    );
    const person = files.characters[0]!;
    person.value = {
      ...asRecord(person.value),
      portraits: {
        default: 'photo_a',
        map: { casual: { neutral: 'photo_a' } },
        outfitNames: { casual: '便装' },
        faceNames: { neutral: '平静' },
      },
    };
    const after = buildProject(toRawProject(files));
    expect(after.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    // 立绘改变会影响画面命令，但不会改变游戏状态和随机进度。
    expect(newGame(after.project!, { seed: 123, runId: 'names' }).state).toEqual(
      newGame(before.project!, { seed: 123, runId: 'names' }).state,
    );
  });
});
