/**
 * 从内核命令流推导出当前画面状态与等待玩家的操作视图。
 * 纯函数，各平台播放器共用。
 */
import type { Command, EditorContext, GameState, LineView, ModuleDef, PendingView, Project } from '@studio/kernel';
import { standardModules } from '@studio/modules';

export interface RuntimeLogItem {
  t: 'command' | 'player';
  command?: Command;
}

export interface SceneState {
  background: string | null;
  image: string | null;
  video: { asset: string; key: number; loop: boolean; then?: string } | null;
  bgm: string | null;
  sfx: { asset: string; key: number } | null;
  text: { line: LineView; key: number } | { narration: string; key: number } | null;
}

export interface ChoiceTiming {
  key: string;
  timer?: number;
  video?: { appearAt?: number };
}

export type RuntimePendingView = (PendingView & { timing?: ChoiceTiming }) | { finished: true } | { unknown: string };

export function deriveScene(log: readonly RuntimeLogItem[]): SceneState {
  const scene: SceneState = { background: null, image: null, video: null, bgm: null, sfx: null, text: null };
  const waits: number[] = [];
  const WAITING = new Set(['showLine', 'narration', 'playVideo', 'wait', 'showChoices']);
  log.forEach((item, key) => {
    if (item.t === 'player') {
      scene.text = null;
      return;
    }
    const c = item.command;
    if (!c) return;
    if (WAITING.has(c.t)) waits.push(key);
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

/** 为模块 pending 视图构造最小只读 EditorContext */
function buildReadOnlyContext(project: Project): EditorContext {
  const characters = project.characters.map((c) => ({ id: c.id, name: c.name }));
  const flows = project.flows.map((f) => ({ id: f.id, ...(f.title ? { title: f.title } : {}) }));
  const assets = project.bundle.assets.map((a) => ({
    id: a.id,
    type: a.type,
    ...(a.name ? { name: a.name } : {}),
  }));
  const variables = [...project.variables.keys()];
  return {
    flowId: '',
    characters,
    flows,
    assets,
    variables,
    outcomes: [],
    configs: project.bundle.configs,
  };
}

export function derivePendingView(
  project: Project,
  state: GameState,
  lastCommands: readonly Command[],
  registry: readonly ModuleDef[] = standardModules,
): RuntimePendingView {
  const p = state.pending;
  if (!p || p.kind === 'finished') return { finished: true };
  if (p.kind === 'advance') return { prompt: '', options: [{ label: '继续', action: { t: 'advance' } }] };
  if (p.kind === 'choice') {
    const shown = [...lastCommands]
      .reverse()
      .find((c): c is Extract<Command, { t: 'showChoices' }> => c.t === 'showChoices');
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
  const ctx = buildReadOnlyContext(project);
  const enabled = new Set(project.modules.map((m) => m.id));
  for (const def of registry) {
    if (!enabled.has(def.id)) continue;
    const render = def.editor?.play?.pendings?.[p.kind];
    if (render) return render(p as unknown as Record<string, unknown>, ctx);
  }
  return { unknown: p.kind };
}
