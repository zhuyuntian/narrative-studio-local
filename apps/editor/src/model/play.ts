/**
 * 编辑器试玩：用内核从开局或指定剧情图开始跑，记下玩家的每个操作。
 * 同样的种子和操作必得同样的结果，所以"回到上一个选择"就是去掉最后一个选择后从头重放。
 * 改变量也记成一个操作，重放时照样生效。纯函数，不依赖界面。
 */
import {
  newGame,
  Run,
  step,
  type Action,
  type Carry,
  type Command,
  type DebugStart,
  type Diagnostic,
  type EditorContext,
  type GameState,
  type PendingView,
  type LineView,
  type Project,
  type StartFrom,
} from '@studio/kernel';

export type Entry = { t: 'action'; action: Action; label: string } | { t: 'setVar'; key: string; value: number };

export interface Session {
  seed: number;
  /** 从哪张剧情图开始；不填从开局开始 */
  flow?: string;
  /** 从这张剧情图的哪个节点开始（画布预览用）；不填从开始节点 */
  node?: string;
  /** 从章节菜单选章：从这一章的开头小节开始，状态用进章记录 */
  start?: StartFrom;
  history: Entry[];
}

/** 试玩记录里的一项 */
export type LogItem =
  | { t: 'command'; command: Command }
  | { t: 'diagnostic'; diagnostic: Diagnostic }
  | { t: 'player'; text: string }
  | { t: 'error'; message: string };

/** 一局里走到一个选择：从这一章的开头（进章记录 + 第 at 项操作起）怎么走到这里（到第 upto 项操作为止） */
export interface Reach {
  chapter: string;
  /** 选项节点：`剧情图/节点` */
  key: string;
  carry: Carry;
  at: number;
  upto: number;
}

export interface PlayState {
  state: GameState | null;
  log: LogItem[];
  /** 最近一次推进产生的命令（等待选项等要用） */
  last: Command[];
  /** 跑到一半出错（内容问题或卡死）时的信息；之后不能再推进 */
  error: string | null;
  /** 已经做了几项操作（含改变量） */
  count: number;
  /** 正在玩的章：进章记录，从第几项操作开始 */
  trail: { chapter: string; carry: Carry; at: number } | null;
  /** 走到过的选择（章节菜单的剧情树从这里跳回） */
  reaches: Reach[];
}

const fromResult = (log: LogItem[], commands: Command[], diagnostics: Diagnostic[]) => {
  for (const command of commands) log.push({ t: 'command', command });
  for (const diagnostic of diagnostics) log.push({ t: 'diagnostic', diagnostic });
};

/** 记下进章、走到选择 */
function track(
  prev: Pick<PlayState, 'trail' | 'reaches'>,
  count: number,
  commands: readonly Command[],
  state: GameState,
): Pick<PlayState, 'trail' | 'reaches' | 'count'> {
  let trail = prev.trail;
  for (const c of commands) if (c.t === 'chapterEnter') trail = { chapter: c.chapter, carry: c.carry, at: count };
  const p = state.pending;
  const reaches =
    trail && p?.kind === 'choice'
      ? [...prev.reaches, { chapter: trail.chapter, key: `${p.flowId}/${p.nodeId}`, carry: trail.carry, at: trail.at, upto: count }]
      : prev.reaches;
  return { trail, reaches, count };
}

export function startPlay(project: Project, session: Pick<Session, 'seed' | 'flow' | 'node' | 'start'>): PlayState {
  const log: LogItem[] = [];
  try {
    const debug: DebugStart | undefined = session.flow
      ? { flow: session.flow, ...(session.node ? { node: session.node } : {}) }
      : undefined;
    const r = newGame(project, {
      seed: session.seed,
      runId: 'editor',
      ...(debug ? { debug } : {}),
      ...(session.start ? { start: session.start } : {}),
    });
    fromResult(log, r.commands, r.diagnostics);
    return { state: r.state, log, last: r.commands, error: null, ...track({ trail: null, reaches: [] }, 0, r.commands, r.state) };
  } catch (e) {
    const message = (e as Error).message;
    log.push({ t: 'error', message });
    return { state: null, log, last: [], error: message, count: 0, trail: null, reaches: [] };
  }
}

/** 在当前结果上再做一个操作 */
export function applyEntry(project: Project, play: PlayState, entry: Entry): PlayState {
  if (!play.state || play.error) return play;
  const log = [...play.log];
  try {
    if (entry.t === 'setVar') {
      const r = new Run(project, JSON.parse(JSON.stringify(play.state)) as GameState);
      r.writeRaw(entry.key, entry.value);
      r.normalize();
      log.push({ t: 'player', text: `把 ${entry.key} 改成 ${r.read(entry.key)}` });
      return { ...play, state: r.state, log, count: play.count + 1 };
    }
    if (entry.label) log.push({ t: 'player', text: entry.label });
    const r = step(project, play.state, entry.action);
    fromResult(log, r.commands, r.diagnostics);
    return { state: r.state, log, last: r.commands, error: null, ...track(play, play.count + 1, r.commands, r.state) };
  } catch (e) {
    const message = (e as Error).message;
    log.push({ t: 'error', message });
    return { ...play, log, error: message };
  }
}

export function replaySession(project: Project, session: Session): PlayState {
  let play = startPlay(project, session);
  for (const entry of session.history) play = applyEntry(project, play, entry);
  return play;
}

/** 从第 from 条记录起，有没有进入 scope 以外的剧情图；有则返回第一张 */
export function leavesScope(play: PlayState, from: number, scope: readonly string[]): string | null {
  for (const item of play.log.slice(from))
    if (item.t === 'command' && item.command.t === 'flowBegin' && !scope.includes(item.command.flowId)) return item.command.flowId;
  return null;
}

const isDecision = (e: Entry) => e.t === 'action' && e.action.t !== 'advance' && e.action.t !== 'skip';

/** 去掉最后一个选择（以及它之后的一切）；没有选择时返回 null */
export function withoutLastDecision(history: readonly Entry[]): Entry[] | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if (e && isDecision(e)) return history.slice(0, i);
  }
  return null;
}

export const hasDecision = (history: readonly Entry[]): boolean => history.some(isDecision);

/** 当前停在哪张图的哪个节点 */
export function position(state: GameState | null): { flowId: string; nodeId: string } | null {
  const ph = state?.phase;
  return ph && ph.k === 'node' ? { flowId: ph.flowId, nodeId: ph.nodeId } : null;
}

/** 模拟客户端此刻的画面：由试玩记录从头推出来 */
export interface Scene {
  background: string | null;
  /** 盖在背景上的图片；换背景时清掉 */
  image: string | null;
  /**
   * 正在播的视频；key 是它在记录里的位置，同一个视频再播一次也会从头开始。
   * then：播完后接着循环的视频（选项节点"进入时先播的视频"之后的等待画面）
   */
  video: { asset: string; key: number; loop: boolean; then?: string } | null;
  bgm: string | null;
  /** 这一步里播的音效（下一步就不算了） */
  sfx: { asset: string; key: number } | null;
  /** 最近的一句台词或旁白；玩家做了选择、换剧情图、播新视频、换背景时清掉 */
  text: { line: LineView; key: number } | { narration: string; key: number } | null;
}

export function sceneOf(log: readonly LogItem[]): Scene {
  const scene: Scene = { background: null, image: null, video: null, bgm: null, sfx: null, text: null };
  /** 让玩家停下来的命令的位置，用来判断音效是不是这一步的 */
  const waits: number[] = [];
  const WAITING = new Set(['showLine', 'narration', 'playVideo', 'wait', 'showChoices']);
  log.forEach((item, key) => {
    if (item.t === 'command' && WAITING.has(item.command.t)) waits.push(key);
    if (item.t === 'player') scene.text = null;
    if (item.t !== 'command') return;
    const c = item.command;
    switch (c.t) {
      case 'flowBegin':
        scene.text = null;
        break;
      case 'setBackground':
        scene.background = c.asset;
        scene.image = null;
        scene.video = null;
        scene.text = null;
        break;
      case 'showImage':
        scene.image = c.asset;
        scene.video = null;
        break;
      case 'playVideo':
        scene.video = { asset: c.asset, key, loop: false };
        scene.text = c.caption ? { line: c.caption, key } : null;
        break;
      case 'showChoices':
        if (c.video) scene.video = { asset: c.video, key, loop: false, ...(c.idleVideo ? { then: c.idleVideo } : {}) };
        else if (c.idleVideo) scene.video = { asset: c.idleVideo, key, loop: true };
        break;
      case 'showLine':
        scene.text = { line: c.line, key };
        break;
      case 'narration':
        scene.text = { narration: c.text, key };
        break;
      case 'playBgm':
        scene.bgm = c.asset;
        break;
      case 'playSfx':
        scene.sfx = { asset: c.asset, key };
        break;
      default:
        break;
    }
  });
  const boundary = waits.length >= 2 ? (waits[waits.length - 2] ?? -1) : -1;
  if (scene.sfx && scene.sfx.key < boundary) scene.sfx = null;
  return scene;
}

/** 选项什么时候出现、限不限时（播放端据此倒计时） */
export interface ChoiceTiming {
  /** 这一次停在选择上的标识：变了就重新计时 */
  key: string;
  /** 限时秒数 */
  timer?: number;
  /** 选项节点自带视频：选项在 appearAt 秒时出现，不填则播完时 */
  video?: { appearAt?: number };
}

export type PlayView = (PendingView & { timing?: ChoiceTiming }) | { finished: true } | { unknown: string };

/** 等待玩家输入时的操作 */
export function pendingView(
  state: GameState,
  last: Command[],
  ctx: EditorContext,
  modulePending: (kind: string) => ((p: Record<string, unknown>, ctx: EditorContext) => PendingView) | undefined,
): PlayView {
  const p = state.pending;
  if (!p || p.kind === 'finished') return { finished: true };
  if (p.kind === 'advance') return { prompt: '', options: [{ label: '继续', action: { t: 'advance' } }] };
  if (p.kind === 'choice') {
    const shown = [...last].reverse().find((c): c is Extract<Command, { t: 'showChoices' }> => c.t === 'showChoices');
    const texts = new Map(shown?.options.map((o) => [o.index, o.text]));
    const timing: ChoiceTiming = {
      key: `${p.point}@${state.actionCount}`,
      ...(p.timer !== undefined ? { timer: p.timer } : {}),
      ...(shown?.video ? { video: shown.appearAt !== undefined ? { appearAt: shown.appearAt } : {} } : {}),
    };
    return {
      prompt: shown?.prompt ?? '选择',
      options: p.visible.map((index) => ({
        label: texts.get(index) ?? `选项 ${index + 1}`,
        action: { t: 'choose', index },
      })),
      ...(timing.timer !== undefined || timing.video ? { timing } : {}),
    };
  }
  const view = modulePending(p.kind);
  return view ? view(p as unknown as Record<string, unknown>, ctx) : { unknown: p.kind };
}

/**
 * 回溯：停在坏结局时回到哪里，换算成要保留的前几项操作。
 * 回到选择：保留到那个选择之前（内核按"第几个操作"记，改变量不算操作）；回到章的开头：保留到进这一章时。
 */
export function rewindHistory(
  history: readonly Entry[],
  play: PlayState,
  target: { kind: 'choice'; actionIndex: number } | { kind: 'chapterStart' },
): Entry[] {
  if (target.kind === 'chapterStart') return history.slice(0, play.trail?.at ?? 0);
  let actions = 0;
  for (let i = 0; i < history.length; i++) {
    if (history[i]?.t !== 'action') continue;
    if (actions === target.actionIndex) return history.slice(0, i);
    actions++;
  }
  return [...history];
}
