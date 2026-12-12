/** 新建工程用的模板：零错误零警告，批量跑局都能结束，每个结局和每张剧情图都走得到 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createFromTemplate,
  formatIssue,
  loadProject,
  readProjectFiles,
  templates,
  buildProject,
  toRawProject,
  writeProject,
} from '@studio/project';
import { runSim } from '@studio/sim';
import { afterAll, describe, expect, it } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'studio-templates-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe.each(templates.map((t) => [t.id] as const))('模板 %s', (id) => {
  const dir = join(root, id);
  writeProject(dir, createFromTemplate(id, { id: `new_${id}`, name: '新工程' }));

  it('写盘后加载没有任何错误和警告', () => {
    expect(loadProject(dir).issues.map(formatIssue)).toEqual([]);
  });

  it('编辑器的读取方式得到同样的结果', () => {
    const { files, issues } = readProjectFiles(dir);
    expect(issues).toEqual([]);
    expect(buildProject(toRawProject(files)).issues).toEqual([]);
  });

  it('批量跑局都能结束，结局和剧情图全部走得到', () => {
    const { project } = loadProject(dir);
    if (!project) throw new Error('无法编译');
    const report = runSim(project, { runs: 600, seed: 1, maxStamp: 60, maxActions: 5000 });
    expect(report).toMatchObject({ errors: 0, stuck: 0, neverFired: [], outcomesNeverReached: [] });
    expect(report.finished).toBe(600);
    expect(Object.keys(report.diagnostics)).not.toContain('ending_scene_missing');
  });
});

describe('章列表', () => {
  let n = 0;
  const load = (chapters: unknown) => {
    const dir = join(root, `chapters_${++n}`);
    const files = createFromTemplate('drama', { id: 'ch_test', name: '章' });
    writeProject(dir, {
      ...files,
      manifest: { ...(files.manifest as object), terms: { chapter: '集', section: '场' }, chapters },
    });
    return loadProject(dir).issues.map(formatIssue);
  };

  it('写对了没有问题', () => {
    expect(load([{ id: 'ch1', title: '接头', sections: ['dock', 'memory', 'caught', 'escape', 'rescue', 'depart'] }])).toEqual([]);
  });

  it('不存在的小节、同一张图写在两章里报警告，章的标识重复报错', () => {
    const issues = load([
      { id: 'ch1', title: '接头', sections: ['dock', 'memory', 'caught', 'nope'] },
      { id: 'ch1', title: '撤离', sections: ['dock', 'escape', 'rescue', 'depart'] },
    ]);
    expect(issues.some((i) => i.includes('小节 nope 不存在'))).toBe(true);
    expect(issues.some((i) => i.includes('剧情图 dock 同时出现在 ch1 和 ch1 两章里'))).toBe(true);
    expect(issues.some((i) => i.includes('章的标识 ch1 重复'))).toBe(true);
  });
});
