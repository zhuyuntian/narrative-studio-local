/**
 * 游戏运行时会话：负责自动存档、旧存档兼容、章节菜单、剧情树回溯与探索统计。
 */
import {
  asList,
  asRecord,
  asText,
  compileProject,
  newGame,
  step,
  type Action,
  type Carry,
  type Command,
  type GameState,
  type ModuleDef,
  type Project,
} from '@studio/kernel';
import { standardModules } from '@studio/modules';
import type { PlatformAdapter } from './adapter.ts';
import type { ExportBundle } from './bundle.ts';
import {
  parseProfile,
  parseSave,
  sanitizeCarry,
  sanitizeProfile,
  type PlayerSettings,
  type ProfileRecord,
  type SaveRecord,
} from './save.ts';
import {
  derivePendingView,
  deriveScene,
  type RuntimeLogItem,
  type RuntimePendingView,
  type SceneState,
} from './scene.ts';

export interface RuntimeNotice {
  kind: 'updated-replayed' | 'updated-chapter-fallback' | 'updated-reset';
  message: string;
}

export interface ChapterMenuItem {
  id: string;
  label: string;
  summary: string;
  opening: string | undefined;
  unlocked: boolean;
  cleared: boolean;
  overwrites: boolean;
}

export interface RewindTarget {
  label: string;
  target: { kind: 'choice'; actionIndex: number } | { kind: 'chapterStart' };
}

export interface TreeChoiceItem {
  key: string;
  prompt: string;
  options: { index: number; text: string; explored: boolean }[];
  reached: boolean;
}

export interface TreeEndItem {
  key: string;
  title: string;
  reached: boolean;
}

export interface ChapterTreeSection {
  id: string;
  label: string;
  choices: TreeChoiceItem[];
  ends: TreeEndItem[];
}

export interface HistoryEntry {
  kind: 'line' | 'narration' | 'choice';
  speaker?: string;
  text: string;
}

export interface SessionSnapshot {
  state: GameState;
  scene: SceneState;
  pending: RuntimePendingView;
  advancing: boolean;
  error: string | null;
  profile: ProfileRecord;
  notice: RuntimeNotice | null;
  /** 本局已走过的对白、旁白与选择记录（只读回看，不可改选，决策 #27） */
  history: HistoryEntry[];
  /** 即将可能播放的下一幕素材 ID 列表（供播放器静默预加载） */
  nextAssetIds: string[];
  usesChapterMenu: boolean;
  chapters: ChapterMenuItem[];
  rewindBack: RewindTarget | null;
  rewindEnabled: boolean;
  rewindJump: 'chapterCleared' | 'anytime' | 'allCleared';
  rewindUnexplored: 'lock' | 'text' | 'hide';
  exploration: {
    exploredOptions: number;
    totalOptions: number;
    exploredEnds: number;
    totalEnds: number;
  };
}

interface InternalRun {
  seed: number;
  start?: { flow: string; carry?: Carry };
  actions: Action[];
  state: GameState;
  log: RuntimeLogItem[];
  last: Command[];
  trail: { chapter: string; carry: Carry; at: number } | null;
  reaches: { chapter: string; key: string; carry: Carry; at: number; upto: number }[];
}

const addUnique = (list: string[], id: string): string[] => (list.includes(id) ? list : [...list, id]);

const ordinalZh = (term: string, index: number): string => `第${index + 1}${term}`;

function executeFromStart(
  project: Project,
  seed: number,
  start: { flow: string; carry?: Carry } | undefined,
  actions: readonly Action[],
): InternalRun {
  const first = newGame(project, {
    seed,
    runId: 'player',
    ...(start ? { start } : {}),
  });
  const log: RuntimeLogItem[] = first.commands.map((command) => ({ t: 'command', command }));
  let state = first.state;
  let last = first.commands;
  let trail: InternalRun['trail'] = null;
  const reaches: InternalRun['reaches'] = [];

  const track = (cmds: readonly Command[], st: GameState, count: number) => {
    for (const c of cmds) if (c.t === 'chapterEnter') trail = { chapter: c.chapter, carry: c.carry, at: count };
    if (trail && st.pending?.kind === 'choice') {
      reaches.push({
        chapter: trail.chapter,
        key: `${st.pending.flowId}/${st.pending.nodeId}`,
        carry: trail.carry,
        at: trail.at,
        upto: count,
      });
    }
  };
  track(first.commands, state, 0);

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (!action) continue;
    log.push({ t: 'player' });
    const res = step(project, state, action);
    for (const command of res.commands) log.push({ t: 'command', command });
    state = res.state;
    last = res.commands;
    track(res.commands, state, i + 1);
  }

  return {
    seed,
    ...(start ? { start } : {}),
    actions: [...actions],
    state,
    log,
    last,
    trail,
    reaches,
  };
}

function absorbIntoProfile(profile: ProfileRecord, run: InternalRun): ProfileRecord {
  let unlocked = profile.unlockedChapters;
  let cleared = profile.clearedChapters;
  const carries = { ...profile.carries };
  let ends = profile.explored.ends;

  for (const item of run.log) {
    if (item.t !== 'command' || !item.command) continue;
    const c = item.command;
    if (c.t === 'chapterEnter') {
      unlocked = addUnique(unlocked, c.chapter);
      carries[c.chapter] = c.carry;
    } else if (c.t === 'chapterClear') {
      cleared = addUnique(cleared, c.chapter);
    } else if (c.t === 'endReached') {
      ends = addUnique(ends, `${c.flowId}/${c.nodeId}`);
    }
  }

  const reach = { ...profile.reach };
  for (const r of run.reaches) {
    reach[r.chapter] = {
      ...reach[r.chapter],
      [r.key]: { carry: r.carry, actions: run.actions.slice(r.at, r.upto) },
    };
  }

  const options = { ...profile.explored.options };
  for (const c of run.state.choices) {
    const key = `${c.flowId}/${c.nodeId}`;
    const had = options[key] ?? [];
    if (c.chosen >= 0 && !had.includes(c.chosen)) {
      options[key] = [...had, c.chosen].sort((a, b) => a - b);
    }
  }

  return {
    ...profile,
    unlockedChapters: unlocked,
    clearedChapters: cleared,
    carries,
    reach,
    explored: { options, ends },
  };
}

function deriveHistory(log: readonly RuntimeLogItem[], choices: GameState['choices']): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  let choiceCursor = 0;
  let lastChoiceTexts: Map<number, string> | null = null;

  for (const item of log) {
    if (item.t === 'player') {
      if (lastChoiceTexts) {
        const rec = choices[choiceCursor];
        if (rec) {
          choiceCursor++;
          const chosenText = lastChoiceTexts.get(rec.chosen);
          if (chosenText) out.push({ kind: 'choice', text: chosenText });
        }
        lastChoiceTexts = null;
      }
      continue;
    }
    const c = item.command;
    if (!c) continue;
    if (c.t === 'showLine') {
      out.push({ kind: 'line', speaker: c.line.speaker, text: c.line.text });
    } else if (c.t === 'narration') {
      out.push({ kind: 'narration', text: c.text });
    } else if (c.t === 'playVideo' && c.caption) {
      out.push({ kind: 'line', speaker: c.caption.speaker, text: c.caption.text });
    } else if (c.t === 'showChoices') {
      lastChoiceTexts = new Map(c.options.map((o) => [o.index, o.text]));
    }
  }
  return out;
}

/** 扫描当前节点后续步骤与直接出口节点的素材 ID，供播放器静默预加载 */
function collectUpcomingAssets(project: Project, state: GameState): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    const id = asText(v);
    if (id) out.add(id);
  };
  const collectStep = (stepObj: unknown) => {
    const r = asRecord(stepObj);
    add(r.bg);
    add(r.image);
    add(r.video);
    add(r.bgm);
    add(r.sfx);
    const line = asRecord(r.line);
    add(line.voice);
    add(line.portrait);
  };
  const collectNode = (nodeObj: unknown, fromStep = 0) => {
    const n = asRecord(nodeObj);
    add(n.video);
    add(n.idleVideo);
    const steps = asList(n.steps);
    for (let i = fromStep; i < Math.min(steps.length, fromStep + 4); i++) collectStep(steps[i]);
  };

  const ph = state.phase;
  if (ph.k !== 'node') return [];
  const flow = project.flowById.get(ph.flowId);
  if (!flow) return [];
  const curNode = flow.nodes[ph.nodeId];
  if (!curNode) return [];

  const curRec = asRecord(curNode);
  const phRec = asRecord(ph);
  const stepIdx = typeof phRec.stepIndex === 'number' ? phRec.stepIndex + 1 : 0;
  collectNode(curNode, stepIdx);

  const nextNodeIds = new Set<string>();
  const directNext = asText(curRec.next);
  if (directNext) nextNodeIds.add(directNext);
  for (const opt of asList(curRec.options)) {
    const optNext = asText(asRecord(opt).next);
    if (optNext) nextNodeIds.add(optNext);
  }
  const timeoutNext = asText(asRecord(curRec.timeout).next);
  if (timeoutNext) nextNodeIds.add(timeoutNext);

  for (const nid of nextNodeIds) {
    const target = flow.nodes[nid];
    if (target) collectNode(target, 0);
  }
  return [...out].slice(0, 12);
}

function rewindTargetOf(state: GameState): RewindTarget | null {
  if (state.pending?.kind !== 'finished') return null;
  const mods = state.modules as Record<string, unknown>;
  const rw = asRecord(mods.rewind);
  const back = asRecord(rw.back);
  const kind = asText(back.kind);
  if (kind === 'choice' && typeof back.actionIndex === 'number') {
    return { label: '回到上一个选择', target: { kind: 'choice', actionIndex: back.actionIndex } };
  }
  if (kind === 'chapterStart') {
    return { label: '回到本章开头', target: { kind: 'chapterStart' } };
  }
  return null;
}

export class RuntimeSession {
  readonly exportBundle: ExportBundle;
  readonly project: Project;
  private readonly adapter: PlatformAdapter;
  private readonly saveKey: string;
  private readonly profileKey: string;
  private run: InternalRun;
  private profile: ProfileRecord;
  private notice: RuntimeNotice | null;
  private error: string | null = null;
  private readonly totalOptions: number;
  private readonly totalEnds: number;

  private constructor(
    exportBundle: ExportBundle,
    project: Project,
    adapter: PlatformAdapter,
    run: InternalRun,
    profile: ProfileRecord,
    notice: RuntimeNotice | null,
  ) {
    this.exportBundle = exportBundle;
    this.project = project;
    this.adapter = adapter;
    const prefix = `studio:${exportBundle.meta.id}:`;
    this.saveKey = `${prefix}save`;
    this.profileKey = `${prefix}profile`;
    this.run = run;
    this.profile = profile;
    this.notice = notice;

    let totalOptions = 0;
    let totalEnds = 0;
    for (const flow of project.flows.values()) {
      for (const node of Object.values(flow.nodes)) {
        if (node.type === 'choice') totalOptions += asList((node as Record<string, unknown>).options).length;
        else if (node.type === 'end') totalEnds += 1;
      }
    }
    this.totalOptions = totalOptions;
    this.totalEnds = totalEnds;
  }

  static async open(
    exportBundle: ExportBundle,
    adapter: PlatformAdapter,
    registry: readonly ModuleDef[] = standardModules,
  ): Promise<RuntimeSession> {
    const project = compileProject(exportBundle.bundle, registry);
    const prefix = `studio:${exportBundle.meta.id}:`;
    const rawProfile = await adapter.store.get(`${prefix}profile`);
    const rawSave = await adapter.store.get(`${prefix}save`);

    let profile = sanitizeProfile(parseProfile(rawProfile), project);
    const save = parseSave(rawSave);
    let run: InternalRun;
    let notice: RuntimeNotice | null = null;

    if (!save) {
      run = executeFromStart(project, adapter.newSeed(), undefined, []);
    } else if (save.contentHash === exportBundle.contentHash) {
      try {
        run = executeFromStart(project, save.seed, save.start, save.actions);
      } catch {
        run = executeFromStart(project, adapter.newSeed(), undefined, []);
        notice = { kind: 'updated-reset', message: '存档已损坏，已为你重新开始（保留已解锁记录）。' };
      }
    } else {
      // 内容哈希变化：按决策 #48 尽量兼容
      const cleanStart = save.start
        ? {
            flow: save.start.flow,
            ...(save.start.carry ? { carry: sanitizeCarry(save.start.carry, project) } : {}),
          }
        : undefined;
      let recovered: InternalRun | null = null;
      if (!cleanStart || project.flowById.has(cleanStart.flow)) {
        try {
          recovered = executeFromStart(project, save.seed, cleanStart, save.actions);
          notice = { kind: 'updated-replayed', message: '游戏内容已更新，已无缝恢复你的当前进度。' };
        } catch {
          recovered = null;
        }
      }
      if (!recovered && save.lastChapter) {
        const chapter = (project.bundle.manifest.chapters ?? []).find((c) => c.id === save.lastChapter?.chapter);
        const opening = chapter?.sections[0];
        if (opening && project.flowById.has(opening)) {
          try {
            const cleanCarry = sanitizeCarry(save.lastChapter.carry, project);
            recovered = executeFromStart(project, adapter.newSeed(), { flow: opening, carry: cleanCarry }, []);
            notice = {
              kind: 'updated-chapter-fallback',
              message: '游戏内容已更新，已为你定位到本章开头继续。',
            };
          } catch {
            recovered = null;
          }
        }
      }
      if (!recovered) {
        recovered = executeFromStart(project, adapter.newSeed(), undefined, []);
        notice = {
          kind: 'updated-reset',
          message: '游戏版本已更新，当前周目已重新开始（已保留章节解锁与探索记录）。',
        };
      }
      run = recovered;
    }

    profile = absorbIntoProfile(profile, run);
    const session = new RuntimeSession(exportBundle, project, adapter, run, profile, notice);
    await session.persist();
    return session;
  }

  private async persist(): Promise<void> {
    const save: SaveRecord = {
      version: 1,
      contentHash: this.exportBundle.contentHash,
      seed: this.run.seed,
      ...(this.run.start ? { start: this.run.start } : {}),
      actions: this.run.actions,
      ...(this.run.trail ? { lastChapter: { chapter: this.run.trail.chapter, carry: this.run.trail.carry } } : {}),
      updatedAt: this.adapter.now(),
    };
    await this.adapter.store.set(this.saveKey, JSON.stringify(save));
    await this.adapter.store.set(this.profileKey, JSON.stringify(this.profile));
  }

  dismissNotice(): void {
    this.notice = null;
  }

  /** 执行玩家操作：先落盘再更新状态（防止刷新/关闭绕过选择锁定） */
  async act(action: Action): Promise<void> {
    if (this.error) return;
    try {
      const res = step(this.project, this.run.state, action);
      const nextActions = [...this.run.actions, action];
      const nextLog: RuntimeLogItem[] = [
        ...this.run.log,
        { t: 'player' },
        ...res.commands.map((command): RuntimeLogItem => ({ t: 'command', command })),
      ];
      let trail = this.run.trail;
      for (const c of res.commands) {
        if (c.t === 'chapterEnter') trail = { chapter: c.chapter, carry: c.carry, at: nextActions.length };
      }
      const reaches =
        trail && res.state.pending?.kind === 'choice'
          ? [
              ...this.run.reaches,
              {
                chapter: trail.chapter,
                key: `${res.state.pending.flowId}/${res.state.pending.nodeId}`,
                carry: trail.carry,
                at: trail.at,
                upto: nextActions.length,
              },
            ]
          : this.run.reaches;

      const nextRun: InternalRun = {
        ...this.run,
        actions: nextActions,
        state: res.state,
        log: nextLog,
        last: res.commands,
        trail,
        reaches,
      };
      const nextProfile = absorbIntoProfile(this.profile, nextRun);
      this.run = nextRun;
      this.profile = nextProfile;
      await this.persist();
    } catch (e) {
      this.error = (e as Error).message;
    }
  }

  async restart(): Promise<void> {
    this.error = null;
    this.notice = null;
    this.run = executeFromStart(this.project, this.adapter.newSeed(), undefined, []);
    this.profile = absorbIntoProfile(this.profile, this.run);
    await this.persist();
  }

  async startChapter(chapterId: string): Promise<void> {
    const chapters = this.project.bundle.manifest.chapters ?? [];
    const index = chapters.findIndex((c) => c.id === chapterId);
    const chapter = chapters[index];
    const opening = chapter?.sections[0];
    if (!chapter || !opening) return;

    this.error = null;
    this.notice = null;
    const resets = asText(asRecord(this.project.bundle.configs.chapters).carry) === 'reset';
    const carry = index === 0 || resets ? undefined : this.profile.carries[chapterId];
    const start = { flow: opening, ...(carry ? { carry: sanitizeCarry(carry, this.project) } : {}) };
    this.run = executeFromStart(this.project, this.adapter.newSeed(), start, []);
    this.profile = absorbIntoProfile(this.profile, this.run);
    await this.persist();
  }

  async jumpToChoice(chapterId: string, choiceKey: string): Promise<void> {
    const chapter = (this.project.bundle.manifest.chapters ?? []).find((c) => c.id === chapterId);
    const opening = chapter?.sections[0];
    const path = this.profile.reach[chapterId]?.[choiceKey];
    if (!chapter || !opening || !path) return;

    this.error = null;
    this.notice = null;
    const start = { flow: opening, carry: sanitizeCarry(path.carry, this.project) };
    this.run = executeFromStart(this.project, this.adapter.newSeed(), start, path.actions);
    this.profile = absorbIntoProfile(this.profile, this.run);
    await this.persist();
  }

  async rewindBadEnd(): Promise<void> {
    const back = rewindTargetOf(this.run.state);
    if (!back) return;
    const kept =
      back.target.kind === 'chapterStart'
        ? this.run.actions.slice(0, this.run.trail?.at ?? 0)
        : this.run.actions.slice(0, back.target.actionIndex);
    this.error = null;
    this.run = executeFromStart(this.project, this.run.seed, this.run.start, kept);
    this.profile = absorbIntoProfile(this.profile, this.run);
    await this.persist();
  }

  async updateSettings(patch: Partial<PlayerSettings>): Promise<void> {
    this.profile = {
      ...this.profile,
      settings: { ...this.profile.settings, ...patch },
    };
    await this.persist();
  }

  /** 获取某一章的剧情分支树（供章节菜单展示） */
  chapterTree(chapterId: string): ChapterTreeSection[] {
    const chapter = (this.project.bundle.manifest.chapters ?? []).find((c) => c.id === chapterId);
    if (!chapter) return [];
    const term = this.project.bundle.manifest.terms?.section ?? '节';
    const reach = this.profile.reach[chapterId] ?? {};

    return chapter.sections.map((flowId, i) => {
      const flow = this.project.flowById.get(flowId);
      const choices: TreeChoiceItem[] = [];
      const ends: TreeEndItem[] = [];
      if (flow) {
        for (const [nodeId, node] of Object.entries(flow.nodes)) {
          const rec = node as Record<string, unknown>;
          const key = `${flowId}/${nodeId}`;
          if (node.type === 'choice') {
            const explored = this.profile.explored.options[key] ?? [];
            choices.push({
              key,
              prompt: asText(rec.title) || asText(rec.prompt) || '选择',
              options: asList(rec.options).map((o, idx) => ({
                index: idx,
                text: asText(asRecord(o).text),
                explored: explored.includes(idx),
              })),
              reached: key in reach,
            });
          } else if (node.type === 'end') {
            ends.push({
              key,
              title: asText(rec.title) || asText(rec.ending) || '结局',
              reached: this.profile.explored.ends.includes(key),
            });
          }
        }
      }
      return {
        id: flowId,
        label: `${ordinalZh(term, i)} ${flow?.title ?? flowId}`.trim(),
        choices,
        ends,
      };
    });
  }

  canJumpInChapter(chapterId: string): boolean {
    const rw = asRecord(this.project.bundle.configs.rewind);
    const jump = asText(rw.jump);
    if (jump === 'anytime') return true;
    if (jump === 'allCleared') {
      const last = (this.project.bundle.manifest.chapters ?? []).at(-1);
      return !!last && this.profile.clearedChapters.includes(last.id);
    }
    return this.profile.clearedChapters.includes(chapterId);
  }

  getSnapshot(): SessionSnapshot {
    const scene = deriveScene(this.run.log);
    const pending = derivePendingView(this.project, this.run.state, this.run.last);
    const advancing = this.run.state.pending?.kind === 'advance';

    const chapterModOn = this.project.modules.some((m) => m.id === 'chapters');
    const chaptersRaw = this.project.bundle.manifest.chapters ?? [];
    const term = this.project.bundle.manifest.terms?.chapter ?? '章';
    const chapters: ChapterMenuItem[] = chaptersRaw.map((c, i) => ({
      id: c.id,
      label: `${ordinalZh(term, i)} ${c.title}`.trim(),
      summary: c.summary ?? '',
      opening: c.sections[0],
      unlocked: i === 0 || this.profile.unlockedChapters.includes(c.id),
      cleared: this.profile.clearedChapters.includes(c.id),
      overwrites: chaptersRaw.slice(i + 1).some((later) => later.id in this.profile.carries),
    }));

    const rewindEnabled = this.project.modules.some((m) => m.id === 'rewind');
    const rw = asRecord(this.project.bundle.configs.rewind);
    const jumpRaw = asText(rw.jump);
    const unexploredRaw = asText(rw.unexplored);

    const exploredOptions = Object.values(this.profile.explored.options).reduce((sum, list) => sum + list.length, 0);

    const history = deriveHistory(this.run.log, this.run.state.choices);
    const nextAssetIds = collectUpcomingAssets(this.project, this.run.state);

    return {
      state: this.run.state,
      scene,
      pending,
      advancing,
      error: this.error,
      profile: this.profile,
      notice: this.notice,
      history,
      nextAssetIds,
      usesChapterMenu: chapterModOn && chapters.length > 0,
      chapters,
      rewindBack: rewindTargetOf(this.run.state),
      rewindEnabled,
      rewindJump: jumpRaw === 'anytime' || jumpRaw === 'allCleared' ? jumpRaw : 'chapterCleared',
      rewindUnexplored: unexploredRaw === 'text' || unexploredRaw === 'hide' ? unexploredRaw : 'lock',
      exploration: {
        exploredOptions,
        totalOptions: this.totalOptions,
        exploredEnds: this.profile.explored.ends.length,
        totalEnds: this.totalEnds,
      },
    };
  }
}
