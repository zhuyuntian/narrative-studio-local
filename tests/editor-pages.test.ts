/** 第 4 段的页面数据：模块启用停用、角色、章节地图、事件列表、素材，以及地址解析 */
import { standardModules } from '@studio/modules';
import type { DocValues } from '@studio/project/files';
import { describe, expect, it } from 'vitest';
import {
  addPlaceholder,
  assetIdFor,
  assetInfo,
  assetUsage,
  mediaPathFor,
  missingNote,
  nextAssetId,
  registerFiles,
  typeFits,
  unusedPlaceholders,
} from '../apps/editor/src/model/assets.ts';
import { runCheck } from '../apps/editor/src/model/check.ts';
import { chapterMap, eventRows, filterEvents } from '../apps/editor/src/model/overview.ts';
import {
  characterIdProblem,
  createCharacter,
  createFlow,
  disableModule,
  editorContext,
  enableModule,
  enabledModules,
  findFlow,
  moduleFootprint,
  nodeEditors,
  replaceFlow,
  type Raw,
} from '../apps/editor/src/model/project.ts';
import type { Edits } from '../apps/editor/src/model/store.ts';
import { parseRoute } from '../apps/editor/src/route.ts';

const apply = (values: DocValues, edits: Edits): DocValues => {
  const next = { ...values, ...edits };
  for (const [k, v] of Object.entries(edits)) if (v === undefined) delete next[k];
  return next;
};
const def = (id: string) => standardModules.find((d) => d.id === id)!;
const ctx = (values: DocValues) => editorContext(values, '', runCheck(values).summary);
const errors = (values: DocValues) => runCheck(values).issues.filter((i) => i.severity === 'error');
const blank: DocValues = {
  'project.yaml': { format: 1, id: 'p', name: '测试', version: '1', modules: [], entry: 'chapter1' },
  'flows/chapter1.yaml': [
    {
      id: 'chapter1',
      owner: 'common',
      kind: 'chapter',
      start: 'n1',
      nodes: { n1: { type: 'scene', steps: [{ narration: '嗨' }], next: 'end' } },
    },
  ],
};

/** 只用编辑器提供的操作，从空白工程搭出启用全部模块、有角色和事件的工程 */
function buildAll(): DocValues {
  let values = blank;
  for (const id of ['stats', 'relations', 'exclusive', 'calendar', 'pool', 'endings'])
    values = apply(values, enableModule(values, def(id), ctx(values)));
  values = apply(values, createCharacter(values, enabledModules(values, standardModules), ctx(values), 'lin', '林晚'));
  values = apply(values, createFlow(values, { id: 'meet', title: '初遇', kind: 'main', owner: 'lin' }));
  const ref = findFlow(values, 'meet')!;
  const pool = def('pool').editor!.flow!;
  expect(pool.expected!(ref.flow, ctx(values))).toBe(true);
  values = apply(values, replaceFlow(values, ref, { ...ref.flow, ext: { pool: pool.create(ctx(values)) } }));
  // 角色默认带一个结局，给它配一张结局场景
  values = apply(values, createFlow(values, { id: 'lin_end', title: '林晚结局', kind: 'ending', owner: 'lin' }));
  const end = findFlow(values, 'lin_end')!;
  const scene = def('endings').editor!.flow!;
  expect(scene.expected!(end.flow, ctx(values))).toBe(true);
  return apply(values, replaceFlow(values, end, { ...end.flow, ext: { endings: scene.create(ctx(values)) } }));
}

describe('模块设置', () => {
  it('从空白工程逐个启用全部模块、建角色、建事件，用的都是默认值，检查没有错误', () => {
    const values = buildAll();
    expect((values['project.yaml'] as Raw).modules).toEqual([
      'stats',
      'relations',
      'exclusive',
      'calendar',
      'pool',
      'endings',
    ]);
    expect(
      Object.keys(values)
        .filter((p) => p.startsWith('modules/'))
        .sort(),
    ).toEqual([
      'modules/calendar.yaml',
      'modules/endings.yaml',
      'modules/exclusive.yaml',
      'modules/pool.yaml',
      'modules/relations.yaml',
      'modules/stats.yaml',
    ]);
    expect(Object.keys((values['characters/lin.yaml'] as Raw).ext as Raw).sort()).toEqual([
      'endings',
      'exclusive',
      'relations',
      'stats',
    ]);
    expect(errors(values)).toEqual([]);
  });

  it('停用模块：移出清单，删掉配置，拿掉角色和剧情图上属于它的数据', () => {
    const values = buildAll();
    expect(moduleFootprint(values, 'pool')).toEqual({ config: true, characters: [], flows: ['初遇'] });
    expect(moduleFootprint(values, 'endings')).toEqual({ config: true, characters: ['林晚'], flows: ['林晚结局'] });
    const next = apply(values, disableModule(values, 'pool'));
    expect((next['project.yaml'] as Raw).modules).not.toContain('pool');
    expect(next['modules/pool.yaml']).toBeUndefined();
    expect(findFlow(next, 'meet')!.flow.ext).toBeUndefined();
    const noStats = apply(values, disableModule(values, 'stats'));
    expect(((noStats['characters/lin.yaml'] as Raw).ext as Raw).stats).toBeUndefined();
    expect(errors(apply(noStats, disableModule(noStats, 'pool')))).toEqual([]);
  });

  it('新角色的标识要合规、不重名、不用保留字', () => {
    const values = buildAll();
    expect(characterIdProblem(values, 'lin')).toBe('已经有这个角色');
    expect(characterIdProblem(values, 'Lin')).toMatch(/小写/);
    expect(characterIdProblem(values, 'common')).toMatch(/保留/);
    expect(characterIdProblem(values, 'zhou')).toBeNull();
  });

  it('新角色照着已有角色带模块数据', () => {
    let values = buildAll();
    const lin = values['characters/lin.yaml'] as Raw;
    values = apply(values, { 'characters/lin.yaml': { ...lin, ext: { stats: (lin.ext as Raw).stats } } });
    const edits = createCharacter(values, enabledModules(values, standardModules), ctx(values), 'zhou', '周砚');
    expect(Object.keys((edits['characters/zhou.yaml'] as Raw).ext as Raw)).toEqual(['stats']);
  });
});

describe('总览', () => {
  it('章节地图：跳转与调用连线，按离开局的距离分列，指向不存在的图单独标出', () => {
    const scene = (next: string) => ({ type: 'scene', steps: [{ narration: '…' }], next });
    const values: DocValues = {
      'project.yaml': { format: 1, id: 'p', name: '测试', version: '1', entry: 'c1' },
      'flows/all.yaml': [
        { id: 'c1', owner: 'common', kind: 'chapter', start: 'n1', nodes: { n1: { type: 'jump', to: 'c2' } } },
        {
          id: 'c2',
          owner: 'common',
          kind: 'chapter',
          start: 'n1',
          nodes: { n1: { type: 'call', flow: 'side', next: 'n2' }, n2: { type: 'jump', to: 'gone' } },
        },
        { id: 'side', owner: 'common', kind: 'part', start: 'n1', nodes: { n1: scene('end') } },
        { id: 'lost', owner: 'common', kind: 'chapter', start: 'n1', nodes: { n1: scene('end') } },
      ],
    };
    const map = chapterMap(values, nodeEditors([...enabledModules(values, standardModules)]));
    expect(map.nodes.map((n) => [n.id, n.depth])).toEqual([
      ['c1', 0],
      ['c2', 1],
      ['side', 2],
      ['lost', 0],
    ]);
    expect(map.edges.map((e) => [e.from, e.to, e.missing])).toEqual([
      ['c1', 'c2', false],
      ['c2', 'side', false],
      ['c2', 'gone', true],
    ]);
  });

  it('事件列表：按时段、天数、角色、分类筛选；没填触发的不会出现在按天筛选里', () => {
    let values = buildAll();
    values = apply(values, createFlow(values, { id: 'later', title: '后来', kind: 'main' }));
    const later = findFlow(values, 'later')!;
    values = apply(
      values,
      replaceFlow(values, later, {
        ...later.flow,
        ext: { pool: { trigger: { slots: ['evening'], days: { from: 3, to: 5 } }, repeat: 'always' } },
      }),
    );
    values = apply(values, createFlow(values, { id: 'quiet', title: '安静', kind: 'main' }));
    const rows = eventRows(values);
    expect(rows.map((r) => [r.id, r.noTrigger, r.repeat])).toEqual([
      ['later', false, '每次'],
      ['meet', false, '一次'],
      ['quiet', true, '一次'],
    ]);
    expect(filterEvents(rows, { day: 4 }).map((r) => r.id)).toEqual(['later', 'meet']);
    expect(filterEvents(rows, { day: 6 }).map((r) => r.id)).toEqual(['meet']);
    expect(filterEvents(rows, { slot: 'evening' }).map((r) => r.id)).toEqual(['later']);
    expect(filterEvents(rows, { owner: 'lin' }).map((r) => r.id)).toEqual(['meet']);
    expect(filterEvents(rows, { kind: 'chapter' })).toEqual([]);
  });
});

describe('素材', () => {
  it('导入的文件登记进清单：id 来自文件名，重名加序号，已登记的不重复', () => {
    const values: DocValues = { 'assets.yaml': [{ id: 'rain', type: 'bg', file: 'media/old.jpg' }] };
    const edits = registerFiles(values, ['media/Rain.png', 'media/old.jpg', 'media/雨夜.mp4', 'media/bgm/theme.mp3']);
    expect(edits['assets.yaml']).toEqual([
      { id: 'rain', type: 'bg', file: 'media/old.jpg' },
      { id: 'rain_2', name: 'Rain', type: 'image', file: 'media/Rain.png', status: 'placeholder' },
      { id: 'video', name: '雨夜', type: 'video', file: 'media/雨夜.mp4', status: 'placeholder' },
      { id: 'theme', name: 'theme', type: 'bgm', file: 'media/bgm/theme.mp3', status: 'placeholder' },
    ]);
    expect(assetIdFor('media/a b-c.png', new Set())).toBe('a_b_c');
    expect(mediaPathFor('a.png')).toBe('media/a.png');
    expect(mediaPathFor('con.png')).toBeNull();
    expect(typeFits('portrait', 'media/a.webp')).toBe(true);
    expect(typeFits('bgm', 'media/a.mp4')).toBe(false);
  });

  it('引用：剧情步骤、节点字段、角色立绘里用到的素材', () => {
    const values: DocValues = {
      'assets.yaml': [
        { id: 'bg_dock', type: 'bg', file: 'media/a.jpg' },
        { id: 'op', type: 'video', file: 'media/op.mp4' },
        { id: 'lin_smile', type: 'portrait', file: 'media/l.png' },
        { id: 'unused', type: 'sfx', file: 'media/u.mp3' },
      ],
      'flows/a.yaml': [
        {
          id: 'a',
          title: '第一章',
          owner: 'common',
          kind: 'chapter',
          start: 'n1',
          nodes: {
            n1: {
              type: 'scene',
              steps: [{ bg: 'bg_dock' }, { video: { id: 'op' } }, { narration: 'bg_dock' }],
              next: 'end',
            },
          },
        },
      ],
      'characters/lin.yaml': {
        id: 'lin',
        name: '林晚',
        portraits: { default: 'lin_smile', map: { casual: { smile: 'lin_smile' } } },
      },
    };
    const usage = assetUsage(values);
    expect(usage.get('bg_dock')).toEqual([{ flowId: 'a', nodeId: 'n1', label: '第一章 / n1' }]);
    expect(usage.get('op')?.length).toBe(1);
    expect(usage.get('lin_smile')).toEqual([{ characterId: 'lin', label: '林晚 的立绘' }]);
    expect(usage.get('unused')).toBeUndefined();
  });
});

describe('占位素材', () => {
  const values: DocValues = {
    'assets.yaml': [
      { id: 'bg_002', type: 'bg', file: 'media/x.jpg', status: 'final' },
      { id: 'bg_007', type: 'bg', file: 'media/bg_007.jpg', status: 'placeholder', description: '雨夜码头' },
      { id: 'other', type: 'bg', file: 'media/bg_008.jpg' },
    ],
  };

  it('自动编号：类型名加三位序号，接着最大号往后，跳过被占的编号和文件', () => {
    expect(nextAssetId(values, 'bg')).toBe('bg_009');
    expect(nextAssetId(values, 'video')).toBe('video_001');
    expect(nextAssetId({}, 'bgm')).toBe('bgm_001');
  });

  it('登记占位：清单末尾加一条，文件按编号和类型给后缀；描述可省', () => {
    const made = addPlaceholder(values, 'video', ' 两人在雨里对峙 ');
    expect(made.id).toBe('video_001');
    expect((made.edits['assets.yaml'] as unknown[]).at(-1)).toEqual({
      id: 'video_001',
      name: '两人在雨里对峙',
      type: 'video',
      file: 'media/video_001.mp4',
      status: 'placeholder',
      description: '两人在雨里对峙',
    });
    expect((addPlaceholder({}, 'bgm', '', 'theme').edits['assets.yaml'] as unknown[])[0]).toEqual({
      id: 'theme',
      name: '音乐 theme',
      type: 'bgm',
      file: 'media/theme.mp3',
      status: 'placeholder',
    });
  });

  it('素材情况与说明：没登记、占位（带描述）、定稿但文件没放', () => {
    expect(missingNote(assetInfo(values, 'nope'))).toBe('素材库里没有');
    expect(missingNote(assetInfo(values, 'bg_007'))).toBe('占位：雨夜码头');
    expect(missingNote(assetInfo(values, 'other'))).toBe('占位');
    expect(missingNote(assetInfo(values, 'bg_002'))).toBe('文件还没放');
  });

  it('没用到的占位素材：只列占位的，定稿的不算', () => {
    const usage = new Map([['bg_007', [{ label: 'x' }]]]);
    expect(unusedPlaceholders(values, usage)).toEqual(['other']);
    expect(unusedPlaceholders(values, new Map())).toEqual(['bg_007', 'other']);
  });
});

describe('地址', () => {
  it('解析各页面的地址', () => {
    expect(parseRoute('#/p/rain')).toEqual({ dir: 'rain', page: 'overview' });
    expect(parseRoute('#/p/rain/f/c1?node=n%201')).toEqual({ dir: 'rain', page: 'flow', flowId: 'c1', nodeId: 'n 1' });
    expect(parseRoute('#/p/rain/c')).toEqual({ dir: 'rain', page: 'characters' });
    expect(parseRoute('#/p/rain/c/lin')).toEqual({ dir: 'rain', page: 'characters', characterId: 'lin' });
    expect(parseRoute('#/p/rain/s')).toEqual({ dir: 'rain', page: 'settings' });
    expect(parseRoute('#/p/rain/a')).toEqual({ dir: 'rain', page: 'assets' });
    expect(parseRoute('#/p/rain/k')).toEqual({ dir: 'rain', page: 'check' });
    expect(parseRoute('#/p/rain/t')).toEqual({ dir: 'rain', page: 'play' });
    expect(parseRoute('#/p/rain/t/c2')).toEqual({ dir: 'rain', page: 'play', playFlow: 'c2' });
    expect(parseRoute('#/p/rain/f')).toEqual({});
    expect(parseRoute('#/')).toEqual({});
  });
});
