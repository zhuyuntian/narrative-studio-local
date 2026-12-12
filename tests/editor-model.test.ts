/** 编辑器数据层：撤销重做、自动保存与冲突、剧情图操作、排版、问题定位、剧本式输入 */
import { builtinModule, type Issue } from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { describe, expect, it } from 'vitest';
import { runCheck } from '../apps/editor/src/model/check.ts';
import {
  addChapter,
  cnNumber,
  createSection,
  freeChapterId,
  groupFlows,
  ordinal,
  placeSection,
  removeChapter,
  sectionPlace,
  shiftSection,
  termsOf,
} from '../apps/editor/src/model/chapters.ts';
import {
  deleteNodes,
  nodeOrder,
  pasteNodes,
  renameNode,
  setPort,
  type PortsOf,
} from '../apps/editor/src/model/flow-ops.ts';
import { issueTarget, issuesOfFlow } from '../apps/editor/src/model/issues.ts';
import { autoLayout, positionsFor } from '../apps/editor/src/model/layout.ts';
import { getIn, setIn } from '../apps/editor/src/model/paths.ts';
import {
  createFlow,
  enabledModules,
  findFlow,
  flowRefs,
  nodeEditors,
  removeFlow,
  replaceFlow,
} from '../apps/editor/src/model/project.ts';
import { portraitChoices, splitSpeaker, tidyPortraits, withText } from '../apps/editor/src/model/script.ts';
import { ConflictError, ProjectStore, type Saver } from '../apps/editor/src/model/store.ts';

const editors = nodeEditors([builtinModule, ...standardModules]);
const portsOf: PortsOf = (node) => editors.get(String(node.type))?.ports(node) ?? [];

class FakeDisk implements Saver {
  files = new Map<string, { value: unknown; revision: string }>();
  trashed: string[] = [];
  private n = 0;
  async save(path: string, value: unknown, base: string | null, force: boolean) {
    const current = this.files.get(path)?.revision ?? null;
    if (!force && current !== base) throw new ConflictError(`${path} 已在编辑器外被修改`);
    const revision = `r${++this.n}`;
    this.files.set(path, { value, revision });
    return { revision };
  }
  async remove(path: string, base: string | null, force: boolean) {
    const current = this.files.get(path)?.revision ?? null;
    if (current !== null && !force && current !== base) throw new ConflictError('冲突');
    this.files.delete(path);
    this.trashed.push(path);
  }
  async trash(path: string) {
    this.trashed.push(path);
  }
}

describe('不可变读写', () => {
  it('只复制路径上的对象，undefined 表示删除', () => {
    const root = { a: { b: [1, 2, 3] }, c: { d: 1 } };
    const out = setIn(root, ['a', 'b', 1], 9) as typeof root;
    expect(out.a.b).toEqual([1, 9, 3]);
    expect(out.c).toBe(root.c);
    expect(root.a.b).toEqual([1, 2, 3]);
    expect(setIn(root, ['a', 'b', 0], undefined)).toEqual({ a: { b: [2, 3] }, c: { d: 1 } });
    expect(setIn(root, ['c', 'd'], undefined)).toEqual({ a: { b: [1, 2, 3] }, c: {} });
    expect(getIn(root, ['a', 'b', 2])).toBe(3);
    expect(getIn(root, ['x', 'y'])).toBeUndefined();
  });
});

describe('工程数据与保存', () => {
  const setup = () => {
    const disk = new FakeDisk();
    disk.files.set('flows/a.yaml', { value: [{ id: 'a' }], revision: 'r0' });
    let clock = 0;
    const store = new ProjectStore(
      {
        'flows/a.yaml': { revision: 'r0', value: [{ id: 'a' }] },
        'flows/bad.yaml': { revision: 'rb', broken: true },
      },
      disk,
      { delay: 10_000, now: () => clock },
    );
    return { disk, store, tick: (ms: number) => (clock += ms) };
  };

  it('撤销与重做；连续输入合并成一步，隔一会儿就分开', () => {
    const { store, tick } = setup();
    store.apply('改标题', { 'flows/a.yaml': [{ id: 'a', title: '一' }] }, 'title');
    tick(200);
    store.apply('改标题', { 'flows/a.yaml': [{ id: 'a', title: '一二' }] }, 'title');
    tick(5000);
    store.apply('改标题', { 'flows/a.yaml': [{ id: 'a', title: '一二三' }] }, 'title');
    expect(store.getState().undo).toBe('改标题');
    store.undo();
    expect(store.get('flows/a.yaml')).toEqual([{ id: 'a', title: '一二' }]);
    store.undo();
    expect(store.get('flows/a.yaml')).toEqual([{ id: 'a' }]);
    expect(store.getState().undo).toBeNull();
    store.redo();
    store.redo();
    expect(store.get('flows/a.yaml')).toEqual([{ id: 'a', title: '一二三' }]);
    store.undo();
    store.apply('新改动', { 'flows/b.yaml': [] });
    expect(store.getState().redo).toBeNull();
  });

  it('together：附带的改动和下一次改动合成一步撤销，用 together 的说明', () => {
    const { store } = setup();
    store.together('新建占位背景', { 'assets.yaml': [{ id: 'bg_001' }] }, () =>
      store.apply('改背景', { 'flows/a.yaml': [{ id: 'a', bg: 'bg_001' }] }, 'bg'),
    );
    expect(store.get('assets.yaml')).toEqual([{ id: 'bg_001' }]);
    expect(store.getState().undo).toBe('新建占位背景');
    store.undo();
    expect(store.get('assets.yaml')).toBeUndefined();
    expect(store.get('flows/a.yaml')).toEqual([{ id: 'a' }]);
    // 里面没有改动时，附带的改动单独算一步
    store.together('新建占位视频', { 'assets.yaml': [{ id: 'video_001' }] }, () => undefined);
    expect(store.getState().undo).toBe('新建占位视频');
    expect(store.get('assets.yaml')).toEqual([{ id: 'video_001' }]);
  });

  it('写坏的文档不会被改动，也不出现在内容里', () => {
    const { store } = setup();
    store.apply('x', { 'flows/bad.yaml': [] });
    expect(store.getState().undo).toBeNull();
    expect(Object.keys(store.values())).toEqual(['flows/a.yaml']);
  });

  it('保存带修订号；撤销回到已保存的内容就不再算未保存', async () => {
    const { store, disk } = setup();
    const before = store.get('flows/a.yaml');
    store.apply('改', { 'flows/a.yaml': [{ id: 'a', title: 'x' }] });
    expect(store.dirty()).toBe(true);
    store.undo();
    expect(store.get('flows/a.yaml')).toBe(before);
    expect(store.dirty()).toBe(false);
    store.redo();
    await store.flush();
    expect(disk.files.get('flows/a.yaml')).toEqual({ value: [{ id: 'a', title: 'x' }], revision: 'r1' });
    expect(store.getState().docs['flows/a.yaml']).toMatchObject({ revision: 'r1', status: 'idle' });
    expect(store.dirty()).toBe(false);
  });

  it('文件在外面被改过时进入冲突，不覆盖；选择覆盖或改用磁盘版本', async () => {
    const { store, disk } = setup();
    disk.files.set('flows/a.yaml', { value: [{ id: 'a', title: '外面改的' }], revision: 'outside' });
    store.apply('改', { 'flows/a.yaml': [{ id: 'a', title: '我改的' }] });
    await store.flush();
    expect(store.getState().docs['flows/a.yaml']?.status).toBe('conflict');
    expect(disk.files.get('flows/a.yaml')?.value).toEqual([{ id: 'a', title: '外面改的' }]);
    expect(store.dirty()).toBe(true);
    await store.flush();
    expect(disk.files.get('flows/a.yaml')?.revision).toBe('outside');

    store.adopt('flows/a.yaml', { revision: 'outside', value: [{ id: 'a', title: '外面改的' }] });
    expect(store.dirty()).toBe(false);
    expect(store.getState().undo).toBeNull();

    disk.files.set('flows/a.yaml', { value: [], revision: 'again' });
    store.apply('改', { 'flows/a.yaml': [{ id: 'a', title: '坚持' }] });
    await store.flush();
    await store.overwrite('flows/a.yaml');
    expect(disk.files.get('flows/a.yaml')?.value).toEqual([{ id: 'a', title: '坚持' }]);
  });

  it('新建与删除文档；撤销删除会重新写回', async () => {
    const { store, disk } = setup();
    store.apply('新建', { 'flows/b.yaml': [{ id: 'b' }] });
    await store.flush();
    expect(disk.files.has('flows/b.yaml')).toBe(true);
    store.apply('删除', { 'flows/b.yaml': undefined });
    await store.flush();
    expect(disk.files.has('flows/b.yaml')).toBe(false);
    expect(store.getState().docs['flows/b.yaml']).toBeUndefined();
    store.undo();
    await store.flush();
    expect(disk.files.get('flows/b.yaml')?.value).toEqual([{ id: 'b' }]);
  });

  it('保存失败时保留改动，下次再试', async () => {
    const { store, disk } = setup();
    const save = disk.save.bind(disk);
    disk.save = async () => {
      throw new Error('连不上本机服务');
    };
    store.apply('改', { 'flows/a.yaml': [{ id: 'a', title: 'x' }] });
    await store.flush();
    expect(store.getState().docs['flows/a.yaml']).toMatchObject({ status: 'error', error: '连不上本机服务' });
    disk.save = save;
    await store.flush();
    expect(store.getState().docs['flows/a.yaml']?.status).toBe('idle');
    expect(disk.files.get('flows/a.yaml')?.value).toEqual([{ id: 'a', title: 'x' }]);
  });
});

describe('剧情图操作', () => {
  const flow = {
    id: 'a',
    start: 'n1',
    nodes: {
      n1: { type: 'scene', steps: [{ narration: '一' }], next: 'ask' },
      ask: {
        type: 'choice',
        options: [
          { text: '左', next: 'left' },
          { text: '右', next: 'n1' },
        ],
      },
      left: { type: 'jump', to: 'b' },
      lone: { type: 'end' },
    },
  };

  it('删除节点：指向它的出口改为播完本图；删掉开头时换一个开头', () => {
    const out = deleteNodes(flow, ['left', 'n1'], portsOf);
    expect(Object.keys(out.nodes as object)).toEqual(['ask', 'lone']);
    expect(getIn(out, ['nodes', 'ask', 'options'])).toEqual([
      { text: '左', next: 'end' },
      { text: '右', next: 'end' },
    ]);
    expect(out.start).toBe('ask');
  });

  it('节点树的顺序：从开头沿出口逐层走，走不到的排在最后', () => {
    expect(nodeOrder({ ...flow, nodes: { lone: { type: 'end' }, ...(flow.nodes as object) } }, portsOf)).toEqual([
      'n1',
      'ask',
      'left',
      'lone',
    ]);
    expect(nodeOrder({ nodes: { a: { type: 'end' } } }, portsOf)).toEqual(['a']);
  });

  it('改节点名：所有指向它的出口和开头一起改', () => {
    const out = renameNode(flow, 'n1', 'opening', portsOf);
    expect(out.start).toBe('opening');
    expect(getIn(out, ['nodes', 'ask', 'options', 1, 'next'])).toBe('opening');
    expect(getIn(out, ['nodes', 'opening', 'next'])).toBe('ask');
  });

  it('连线就是写出口字段', () => {
    expect(getIn(setPort(flow, 'ask', ['options', 0, 'next'], 'lone'), ['nodes', 'ask', 'options', 0, 'next'])).toBe(
      'lone',
    );
  });

  it('粘贴：重名的改名，内部连线跟着改，指向别处的保留或改为播完本图', () => {
    const clip = {
      nodes: {
        n1: { type: 'scene', steps: [], next: 'ask' },
        ask: {
          type: 'choice',
          options: [
            { text: '甲', next: 'n1' },
            { text: '乙', next: 'lone' },
            { text: '丙', next: 'gone' },
          ],
        },
      },
      positions: {},
    };
    const { flow: out, idMap } = pasteNodes(flow, clip, portsOf);
    expect(idMap).toEqual({ n1: 'n2', ask: 'n3' });
    expect(getIn(out, ['nodes', 'n2', 'next'])).toBe('n3');
    expect(getIn(out, ['nodes', 'n3', 'options'])).toEqual([
      { text: '甲', next: 'n2' },
      { text: '乙', next: 'lone' },
      { text: '丙', next: 'end' },
    ]);
    expect(getIn(out, ['nodes', 'n1'])).toBe(flow.nodes.n1);
  });

  it('自动排版按连线分层，走不到的放在最右', () => {
    const pos = autoLayout(flow, portsOf);
    expect(pos.n1?.x).toBe(0);
    expect(pos.ask?.x).toBeGreaterThan(pos.n1?.x ?? 0);
    expect(pos.left?.x).toBeGreaterThan(pos.ask?.x ?? 0);
    expect(pos.lone?.x).toBeGreaterThan(pos.left?.x ?? 0);
    const partial = positionsFor(flow, { nodes: { n1: { x: 10, y: 20 }, ask: { x: 400, y: 20 } } }, portsOf);
    expect(partial.n1).toEqual({ x: 10, y: 20 });
    expect(partial.left?.y).toBeGreaterThan(20);
  });
});

describe('工程级操作与检查', () => {
  const values = {
    'project.yaml': { format: 1, id: 'p', name: '测试', version: '1', modules: ['stats'] },
    'modules/stats.yaml': { character: { trust: { min: 0, max: 10 } } },
    'flows/multi.yaml': [
      {
        id: 'a',
        owner: 'common',
        kind: 'chapter',
        start: 'n1',
        nodes: { n1: { type: 'scene', steps: [{ narration: '嗨' }], next: 'end' } },
      },
      { id: 'b', owner: 'common', kind: 'chapter', start: 'n1', nodes: { n1: { type: 'nope' } } },
    ],
  };

  it('列出剧情图、启用的模块；新建剧情图时没有开局就设为开局', () => {
    expect(flowRefs(values).map((f) => [f.id, f.path, f.index])).toEqual([
      ['a', 'flows/multi.yaml', 0],
      ['b', 'flows/multi.yaml', 1],
    ]);
    expect(enabledModules(values, standardModules).map((d) => d.id)).toEqual(['kernel', 'stats']);
    const edits = createFlow(values, { id: 'c', title: '第三章', kind: 'chapter' });
    expect(Object.keys(edits)).toEqual(['flows/c.yaml']);
    expect(
      createFlow({ 'project.yaml': values['project.yaml'] }, { id: 'c', title: '', kind: 'chapter' })['project.yaml'],
    ).toMatchObject({ entry: 'c' });
  });

  it('删除多图文件里的一张只拿掉那一项，单图文件整个删掉', () => {
    const ref = findFlow(values, 'b')!;
    const { edits, trashCopy } = removeFlow(values, ref);
    expect(trashCopy).toBe(true);
    expect((edits['flows/multi.yaml'] as unknown[]).length).toBe(1);
    expect(edits['layout/b.json']).toBeUndefined();
    expect('layout/b.json' in edits).toBe(true);
    const single = { 'flows/c.yaml': [{ id: 'c' }] };
    expect(removeFlow(single, findFlow(single, 'c')!).edits['flows/c.yaml']).toBeUndefined();
    expect(replaceFlow(values, ref, { id: 'b', title: '改' })['flows/multi.yaml']).toEqual([
      values['flows/multi.yaml'][0],
      { id: 'b', title: '改' },
    ]);
  });

  it('检查结果能对应到剧情图和节点；结构错误时仍给出问题', () => {
    const { issues, summary } = runCheck(values);
    const bad = issues.find((i) => i.message.includes('type 应为'));
    expect(bad && issueTarget(bad)).toEqual({ flowId: 'b' });
    expect(summary?.variables).toEqual([]);
    const fake: Issue[] = [
      { severity: 'error', where: '剧情图 a / 节点 n1 / 第 2 步', message: 'x' },
      { severity: 'warning', where: '剧情图 a', message: 'y' },
      { severity: 'error', where: '剧情图 b / 节点 n1', message: 'z' },
    ];
    const a = issuesOfFlow(fake, 'a');
    expect(a.flow.map((i) => i.message)).toEqual(['y']);
    expect(a.nodes.get('n1')?.map((i) => i.message)).toEqual(['x']);
  });
});

describe('剧本式输入', () => {
  const people = [{ id: 'lin', name: '林晚' }];
  it('"角色名：台词"拆出说话人，只认已有角色和"旁白"', () => {
    expect(splitSpeaker('林晚：你好', people)).toEqual({ who: 'lin', text: '你好' });
    expect(splitSpeaker('lin: hi', people)).toEqual({ who: 'lin', text: 'hi' });
    expect(splitSpeaker('旁白：夜深了', people)).toEqual({ who: '', text: '夜深了' });
    expect(splitSpeaker('注意：前方', people)).toBeNull();
    expect(splitSpeaker('没有冒号', people)).toBeNull();
  });
  it('改文字时保留配音和表情；没有说话人就是旁白', () => {
    const step = { line: { who: 'lin', text: '旧', voice: 'v1', face: 'smile' } };
    expect(withText(step, 'lin', '新')).toEqual({ line: { who: 'lin', text: '新', voice: 'v1', face: 'smile' } });
    expect(withText(step, '', '新')).toEqual({ narration: '新' });
    expect(withText({ narration: '旧' }, 'lin', '新')).toEqual({ line: { who: 'lin', text: '新' } });
  });
  it('立绘表给出可选的服装、表情和实际显示的立绘，取法和内核一致', () => {
    const lin = {
      portraits: {
        default: 'lin_default',
        map: { casual: { neutral: 'c_n', smile: 'c_s' }, work: { neutral: 'w_n', sad: 'w_sad' } },
      },
    };
    expect(portraitChoices(lin, {})).toEqual({
      outfits: ['casual', 'work'],
      faces: ['neutral', 'smile'],
      defaultOutfit: 'casual',
      asset: 'c_n',
    });
    expect(portraitChoices(lin, { outfit: 'work', face: 'sad' })).toMatchObject({
      faces: ['neutral', 'sad'],
      asset: 'w_sad',
    });
    // 这套服装没有这个表情：退回默认立绘（内核同样处理，检查会给警告）
    expect(portraitChoices(lin, { outfit: 'work', face: 'smile' })?.asset).toBe('lin_default');
    expect(portraitChoices({ name: '路人' }, { face: 'smile' })).toBeNull();
  });
});

describe('立绘设置', () => {
  it('什么都没填时整个去掉；只填默认立绘时补空的服装表', () => {
    expect(tidyPortraits({})).toBeUndefined();
    expect(tidyPortraits({ default: '', map: {} })).toBeUndefined();
    expect(tidyPortraits({ default: 'lin_default' })).toEqual({ default: 'lin_default', map: {} });
    const full = { default: 'a', map: { casual: { smile: 'b' } } };
    expect(tidyPortraits(full)).toBe(full);
  });
});

describe('章与小节', () => {
  const values = {
    'project.yaml': {
      id: 'p',
      terms: { chapter: '集', section: '场' },
      chapters: [
        { id: 'ch1', title: '接头', sections: ['a', 'gone'] },
        { id: 'ch2', title: '撤离', sections: ['c', 'b', 'a'] },
      ],
    },
    'flows/a.yaml': [{ id: 'a' }, { id: 'b' }],
    'flows/c.yaml': [{ id: 'c' }],
    'flows/d.yaml': [{ id: 'd' }],
  };

  it('中文编号', () => {
    expect([1, 9, 10, 12, 20, 21, 99, 100].map(cnNumber)).toEqual([
      '一',
      '九',
      '十',
      '十二',
      '二十',
      '二十一',
      '九十九',
      '100',
    ]);
    expect(ordinal('集', 1)).toBe('第二集');
  });

  it('按章分组：不存在的跳过，写在两章里的算前一章，其余归未分章', () => {
    const g = groupFlows(values);
    expect(g.chapters.map((c) => [c.chapter.title, c.sections.map((s) => s.id)])).toEqual([
      ['接头', ['a']],
      ['撤离', ['c', 'b']],
    ]);
    expect(g.loose.map((r) => r.id)).toEqual(['d']);
    expect(sectionPlace(values, 'b')).toMatchObject({ chapterIndex: 1, sectionIndex: 1 });
    expect(sectionPlace(values, 'd')).toBeUndefined();
  });

  it('叫法不填为 章 / 节', () => {
    expect(termsOf(values)).toEqual({ chapter: '集', section: '场' });
    expect(termsOf({ 'project.yaml': {} })).toEqual({ chapter: '章', section: '节' });
  });
});

describe('改章列表', () => {
  const m = {
    id: 'p',
    chapters: [
      { id: 'ch1', title: '一', sections: ['a', 'b'] },
      { id: 'ch2', title: '二', sections: ['c'] },
    ],
  };
  const secs = (x: Record<string, unknown>) => (x.chapters as { sections: string[] }[]).map((c) => c.sections);

  it('新建章、换章、调顺序、删章', () => {
    expect(freeChapterId(m)).toBe('ch3');
    expect(secs(addChapter(m, { id: 'ch3', title: '三' }))).toEqual([['a', 'b'], ['c'], []]);
    expect(secs(placeSection(m, 'a', 'ch2'))).toEqual([['b'], ['c', 'a']]);
    expect(secs(placeSection(m, 'c', 'ch1', 0))).toEqual([['c', 'a', 'b'], []]);
    expect(secs(placeSection(m, 'b', null))).toEqual([['a'], ['c']]);
    expect(secs(shiftSection(m, 'b', -1))).toEqual([['b', 'a'], ['c']]);
    expect(secs(shiftSection(m, 'a', -1))).toEqual([['a', 'b'], ['c']]);
    expect(secs(removeChapter(m, 'ch1'))).toEqual([['c']]);
  });

  it('新建小节：建剧情图并加到章末尾', () => {
    const edits = createSection({ 'project.yaml': m }, 'ch2', { id: 'ch2_s1', title: '车站', kind: 'chapter' });
    expect(Object.keys(edits).sort()).toEqual(['flows/ch2_s1.yaml', 'project.yaml']);
    expect(secs(edits['project.yaml'] as Record<string, unknown>)).toEqual([
      ['a', 'b'],
      ['c', 'ch2_s1'],
    ]);
  });
});
