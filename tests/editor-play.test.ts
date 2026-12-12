/** 第 5 段：试玩（重放、回到上一个选择、改变量、模块的等待显示）、检查面板分组、素材需求清单 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EditorContext, GameState, PendingView, Project } from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { buildProject, createFromTemplate, readProjectDocs, toRawProject, writeProject } from '@studio/project';
import { filesFromDocs, type DocValues } from '@studio/project/files';
import { afterAll, describe, expect, it } from 'vitest';
import { applyReturned, matchReturned, needCsv, needJson, needRows } from '../apps/editor/src/model/assets.ts';
import { issueArea } from '../apps/editor/src/model/issues.ts';
import {
  applyEntry,
  hasDecision,
  leavesScope,
  position,
  replaySession,
  sceneOf,
  startPlay,
  withoutLastDecision,
  type Entry,
  type LogItem,
  type PlayState,
} from '../apps/editor/src/model/play.ts';
import { editorContext } from '../apps/editor/src/model/project.ts';
import { flowVisuals, nodeVisuals } from '../apps/editor/src/model/visuals.ts';

const root = mkdtempSync(join(tmpdir(), 'studio-play-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const built = new Map<string, { project: Project; values: DocValues; ctx: EditorContext }>();

function template(id: string): { project: Project; values: DocValues; ctx: EditorContext } {
  const cached = built.get(id);
  if (cached) return cached;
  const files = createFromTemplate(id, { id: `t_${id}`, name: id });
  const dir = join(root, id);
  writeProject(dir, files);
  const values = Object.fromEntries(Object.entries(readProjectDocs(dir).docs).map(([k, v]) => [k, v.value]));
  const { project } = buildProject(toRawProject(files));
  if (!project) throw new Error('模板无法编译');
  const out = { project, values, ctx: editorContext(values, '', null) };
  built.set(id, out);
  return out;
}

const pendingViews = new Map(standardModules.flatMap((d) => Object.entries(d.editor?.play?.pendings ?? {})));

/** 像试玩界面一样往下走：继续、选第 pick 个可见选项、按模块的显示选第一个操作 */
function nextEntry(state: GameState, ctx: EditorContext, pick = 0): Entry | null {
  const p = state.pending;
  if (!p || p.kind === 'finished') return null;
  if (p.kind === 'advance') return { t: 'action', action: { t: 'advance' }, label: '' };
  if (p.kind === 'choice') {
    const index = p.visible[Math.min(pick, p.visible.length - 1)] ?? 0;
    return { t: 'action', action: { t: 'choose', index }, label: `选项 ${index + 1}` };
  }
  const view = pendingViews.get(p.kind)?.(p as unknown as Record<string, unknown>, ctx) as PendingView;
  expect(view.options.length, `${p.kind} 要有可选的操作`).toBeGreaterThan(0);
  const o = view.options[Math.min(pick, view.options.length - 1)]!;
  return { t: 'action', action: o.action, label: o.label };
}

function playThrough(project: Project, ctx: EditorContext, seed: number, pick = 0, limit = 5000) {
  let play: PlayState = startPlay(project, { seed });
  const history: Entry[] = [];
  for (let i = 0; i < limit && play.state && !play.error; i++) {
    const e = nextEntry(play.state, ctx, pick);
    if (!e) break;
    history.push(e);
    play = applyEntry(project, play, e);
  }
  return { play, history };
}

describe('试玩', () => {
  it('抉择剧：一路走到周目结束，记录里有剧情图开头和对白', () => {
    const { project, ctx } = template('drama');
    const { play } = playThrough(project, ctx, 1);
    expect(play.error).toBeNull();
    expect(play.state?.pending?.kind).toBe('finished');
    expect(play.log.some((l) => l.t === 'command' && l.command.t === 'flowBegin')).toBe(true);
    expect(play.log.some((l) => l.t === 'command' && (l.command.t === 'showLine' || l.command.t === 'narration'))).toBe(
      true,
    );
  });

  it('恋爱养成：日程按模块声明的选项选，能走到结局', () => {
    const { project, ctx } = template('dating');
    for (const pick of [0, 1, 2]) {
      const { play } = playThrough(project, ctx, 7, pick);
      expect(play.error, `pick=${pick}`).toBeNull();
      expect(play.state?.pending?.kind).toBe('finished');
      expect(play.log.some((l) => l.t === 'command' && l.command.t === 'finaleSummary')).toBe(true);
    }
  });

  it('重放同样的操作得到同样的结果；回到上一个选择就是去掉它重放', () => {
    const { project, ctx } = template('drama');
    const { play, history } = playThrough(project, ctx, 3, 1);
    const again = replaySession(project, { seed: 3, history });
    expect(again.state).toEqual(play.state);
    expect(again.log).toEqual(play.log);

    expect(hasDecision(history)).toBe(true);
    const back = withoutLastDecision(history)!;
    expect(back.length).toBeLessThan(history.length);
    const rewound = replaySession(project, { seed: 3, history: back });
    expect(rewound.state?.pending?.kind).toBe('choice');
    expect(position(rewound.state)).not.toBeNull();
    expect(withoutLastDecision([{ t: 'action', action: { t: 'advance' }, label: '' }])).toBeNull();
  });

  it('改变量算一步：按范围截断，重放时照样生效', () => {
    const { project, ctx } = template('drama');
    const [key, decl] = [...project.variables.entries()][0]!;
    let play = startPlay(project, { seed: 1 });
    const set: Entry = { t: 'setVar', key, value: decl.max + 100 };
    play = applyEntry(project, play, set);
    expect(play.state?.vars[key]).toBe(decl.max);
    const next = nextEntry(play.state!, ctx)!;
    play = applyEntry(project, play, next);
    expect(replaySession(project, { seed: 1, history: [set, next] }).state).toEqual(play.state);
  });

  it('从指定剧情图开始；剧情图不存在时报错，不再推进', () => {
    const { project } = template('drama');
    const second = project.flows[1]!.id;
    const play = startPlay(project, { seed: 1, flow: second });
    expect(play.log[0]).toMatchObject({ t: 'command', command: { t: 'flowBegin', flowId: second } });
    const bad = startPlay(project, { seed: 1, flow: 'nope' });
    expect(bad.error).toBeTruthy();
    expect(applyEntry(project, bad, { t: 'action', action: { t: 'advance' }, label: '' })).toBe(bad);
  });

  it('画布预览可以从剧情图的某个节点开始；节点不存在时报错', () => {
    const { project } = template('drama');
    const play = startPlay(project, { seed: 1, flow: 'dock', node: 'ask' });
    expect(play.error).toBeNull();
    expect(position(play.state)).toEqual({ flowId: 'dock', nodeId: 'ask' });
    expect(play.state?.pending?.kind).toBe('choice');
    expect(startPlay(project, { seed: 1, flow: 'dock', node: 'nope' }).error).toContain('nope');
  });

  it('小节画布的预览：能认出下一步进入了画布以外的剧情图', () => {
    const { project } = template('drama');
    const at = startPlay(project, { seed: 1, flow: 'dock', node: 'ask' });
    expect(leavesScope(at, 0, ['dock'])).toBeNull();
    // 选"直接交给对方"跳到 memory
    const next = applyEntry(project, at, { t: 'action', action: { t: 'choose', index: 0 }, label: '直接交给对方' });
    expect(leavesScope(next, at.log.length, ['dock'])).toBe('memory');
    expect(leavesScope(next, at.log.length, ['dock', 'memory'])).toBeNull();
    // 从跳转节点开始：一开始就进了别的图
    expect(leavesScope(startPlay(project, { seed: 1, flow: 'dock', node: 'go' }), 0, ['dock'])).toBe('memory');
  });
});

describe('模拟客户端的画面', () => {
  const cmd = (command: Extract<LogItem, { t: 'command' }>['command']): LogItem => ({ t: 'command', command });
  const line = { who: 'lin', speaker: '林晚', text: '早。', portrait: 'lin_smile' };

  it('从记录推出当前画面：换背景清掉图片和视频，最后一句话留到玩家做选择', () => {
    const log: LogItem[] = [
      cmd({ t: 'playBgm', asset: 'theme' }),
      cmd({ t: 'showImage', asset: 'cg1' }),
      cmd({ t: 'setBackground', asset: 'room' }),
      cmd({ t: 'showLine', line }),
      { t: 'player', text: '选项一' },
      cmd({ t: 'narration', text: '窗外下着雨。' }),
    ];
    const s = sceneOf(log);
    expect(s).toMatchObject({ background: 'room', image: null, video: null, bgm: 'theme' });
    expect(s.text).toEqual({ narration: '窗外下着雨。', key: 5 });
    // 玩家做了选择、播新视频后，之前的话不再显示
    expect(sceneOf(log.slice(0, 5)).text).toBeNull();
    expect(sceneOf([...log, cmd({ t: 'playVideo', asset: 'v2', skippable: true })]).text).toBeNull();
  });

  it('视频带字幕时字幕算当前一句；选择时的待机视频循环播放；停止音乐清掉 bgm', () => {
    const s = sceneOf([
      cmd({ t: 'playBgm', asset: 'theme' }),
      cmd({ t: 'playVideo', asset: 'v1', skippable: true, caption: line }),
      cmd({ t: 'showChoices', point: 'p', idleVideo: 'idle', options: [{ index: 0, text: '好' }] }),
      cmd({ t: 'playBgm', asset: null }),
    ]);
    expect(s.video).toEqual({ asset: 'idle', key: 2, loop: true });
    expect(s.text).toEqual({ line, key: 1 });
    expect(s.bgm).toBeNull();
    expect(sceneOf([])).toEqual({ background: null, image: null, video: null, bgm: null, sfx: null, text: null });
  });

  it('音效只算当前这一步的：上一句之前的音效不再显示', () => {
    const log: LogItem[] = [
      cmd({ t: 'playSfx', asset: 'door' }),
      cmd({ t: 'showLine', line }),
      cmd({ t: 'playSfx', asset: 'rain' }),
      cmd({ t: 'narration', text: '雨下大了。' }),
    ];
    expect(sceneOf(log).sfx).toEqual({ asset: 'rain', key: 2 });
    expect(sceneOf(log.slice(0, 2)).sfx).toEqual({ asset: 'door', key: 0 });
    expect(sceneOf([...log.slice(0, 2), cmd({ t: 'narration', text: '……' })]).sfx).toBeNull();
  });
});

describe('检查面板', () => {
  it('问题按位置分组，并能对应到页面', () => {
    const values: DocValues = {
      'characters/lin.yaml': { id: 'lin', name: '林晚' },
      'flows/a.yaml': [{ id: 'a', title: '第一章' }],
    };
    const area = (i: Parameters<typeof issueArea>[0]) => issueArea(i, values);
    expect(area({ severity: 'error', where: '剧情图 a / 节点 n1', message: 'x' })).toMatchObject({
      key: 'flow:a',
      label: '剧情图 第一章',
      page: 'flow',
      nodeId: 'n1',
    });
    expect(
      area({ severity: 'error', where: '角色 lin', message: 'x', loc: { file: 'characters/lin.yaml' } }),
    ).toMatchObject({
      label: '角色 林晚',
      page: 'character',
      characterId: 'lin',
    });
    expect(area({ severity: 'error', where: '模块 calendar', message: 'x' }).page).toBe('settings');
    expect(area({ severity: 'error', where: 'x', message: 'y', loc: { file: 'modules/pool.yaml' } }).page).toBe(
      'settings',
    );
    expect(area({ severity: 'warning', where: '素材 bg', message: 'y', loc: { file: 'assets.yaml' } }).page).toBe(
      'assets',
    );
    expect(area({ severity: 'warning', where: '别处', message: 'y' })).toMatchObject({ key: 'other', page: 'none' });
  });

  it('编辑器的检查（不经磁盘）也带文件位置：新角色缺结局场景归到这个角色', () => {
    const { values } = template('dating');
    const next: DocValues = {
      ...values,
      'characters/su.yaml': { id: 'su', name: '苏晴', ext: { endings: [{ id: 'su_end', title: '结局' }] } },
    };
    const { files } = filesFromDocs(next);
    const issue = buildProject(toRawProject(files)).issues.find((i) => i.message === '没有对应的结局场景');
    expect(issue?.loc).toEqual({ file: 'characters/su.yaml' });
    expect(issueArea(issue!, next)).toMatchObject({ page: 'character', characterId: 'su', label: '角色 苏晴' });
  });
});

describe('素材需求清单', () => {
  const values: DocValues = {
    'characters/lin.yaml': { id: 'lin', name: '林晚' },
    'assets.yaml': [
      {
        id: 'bg_dock',
        type: 'bg',
        file: 'media/bg_dock.jpg',
        status: 'placeholder',
        location: '码头',
        description: '雨夜，"远处"有汽笛',
      },
      { id: 'lin_smile', type: 'portrait', file: 'media/lin/smile.png', character: 'lin', outfit: 'casual' },
      { id: 'op', type: 'video', file: 'media/op.mp4', status: 'final' },
    ],
  };

  it('只列占位的素材；CSV 带 BOM、中文类型、引号转义；JSON 给程序用', () => {
    const rows = needRows(values);
    expect(rows.map((r) => r.id)).toEqual(['bg_dock', 'lin_smile']);
    expect(rows[1]).toMatchObject({ character: '林晚', outfit: 'casual' });
    const csv = needCsv(rows);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('编号,名称,类型,角色,服装,场景,描述,批次,文件,备注');
    expect(lines[1]).toBe('bg_dock,bg_dock,背景,,,码头,"雨夜，""远处""有汽笛",,media/bg_dock.jpg,');
    expect(JSON.parse(needJson({ id: 'p', name: '测试' }, rows))).toMatchObject({
      format: 1,
      project: { id: 'p' },
      assets: [{ id: 'bg_dock' }, { id: 'lin_smile' }],
    });
  });

  it('按编号导回：对上的放回原位（扩展名不同就换扩展名），占位改成初稿', () => {
    const { matched, unmatched } = matchReturned(values, ['BG_DOCK.jpg', 'lin_smile.webp', 'who.png', 'op.txt']);
    expect(matched).toEqual([
      { name: 'BG_DOCK.jpg', assetId: 'bg_dock', path: 'media/bg_dock.jpg' },
      { name: 'lin_smile.webp', assetId: 'lin_smile', path: 'media/lin/smile.webp' },
    ]);
    expect(unmatched).toEqual(['who.png', 'op.txt']);
    const list = applyReturned(values, matched)['assets.yaml'] as Record<string, unknown>[];
    expect(list.map((a) => [a.id, a.file, a.status])).toEqual([
      ['bg_dock', 'media/bg_dock.jpg', 'draft'],
      ['lin_smile', 'media/lin/smile.webp', 'draft'],
      ['op', 'media/op.mp4', 'final'],
    ]);
  });
});

describe('画面缩略图', () => {
  const lin = {
    id: 'lin',
    portraits: { default: 'lin_default', map: { casual: { neutral: 'lin_casual', smile: 'lin_smile' } } },
  };
  const people = new Map<string, unknown>([['lin', lin]]);

  it('按先后列出背景、视频、图片和说话人的立绘，同一素材只列一次', () => {
    const node = {
      steps: [
        { bg: 'room' },
        { video: { id: 'v1' } },
        { line: { who: 'lin', text: '早', face: 'smile' } },
        { line: { who: 'lin', text: '嗯', face: 'smile' } },
        { line: { who: 'nobody', text: '？' } },
        { image: 'cg' },
      ],
      idleVideo: 'idle',
    };
    expect(nodeVisuals(node, people)).toEqual([
      { kind: 'bg', asset: 'room' },
      { kind: 'video', asset: 'v1' },
      { kind: 'portrait', asset: 'lin_smile' },
      { kind: 'image', asset: 'cg' },
      { kind: 'video', asset: 'idle' },
    ]);
    expect(nodeVisuals({ steps: 'broken' }, people)).toEqual([]);
  });

  it('整张剧情图从开始节点起合起来', () => {
    const flow = { start: 'b', nodes: { a: { steps: [{ bg: 'x' }] }, b: { steps: [{ bg: 'y' }, { bg: 'x' }] } } };
    expect(flowVisuals(flow, people).map((v) => v.asset)).toEqual(['y', 'x']);
  });
});
