/**
 * 试玩：从开局或选中的剧情图开始，按剧本方式显示播放内容；可以查看和修改变量、回到上一个选择。
 * 没有素材文件的地方用文字占位。内容有错误时先提示。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AppWindow,
  BookOpen,
  ExternalLink,
  Music,
  Play,
  RotateCcw,
  Shuffle,
  SkipForward,
  Timer,
  Undo2,
} from 'lucide-react';
import {
  asList,
  asRecord,
  asText,
  type Command,
  type EditorContext,
  type Project as KernelProject,
} from '@studio/kernel';
import { buildProject } from '@studio/project/build';
import { filesFromDocs, toRawProject, type DocValues } from '@studio/project/files';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import { useProject } from '../editor/context.ts';
import { IssueList } from '../editor/IssueList.tsx';
import {
  applyEntry,
  hasDecision,
  pendingView,
  position,
  replaySession,
  rewindHistory,
  sceneOf,
  startPlay,
  withoutLastDecision,
  type Entry,
  type LogItem,
  type PlayState,
  type Session,
} from '../model/play.ts';
import { flowLabel, flowRefs, manifestOf } from '../model/project.ts';
import { useMediaLookup, type MediaLookup } from '../editor/media.ts';
import { checkHref, flowHref } from '../route.ts';
import { Choice, Confirm, Field } from '../ui/parts.tsx';
import type { RewindService } from '@studio/modules';
import {
  absorbPlay,
  canJump,
  chapterTree,
  EMPTY_PROGRESS,
  menuItems,
  rewindSettings,
  parseProgress,
  resetsBetweenChapters,
  usesChapterMenu,
  type Progress,
} from '../model/chapter-progress.ts';
import { termsOf } from '../model/chapters.ts';
import { ChapterMenu } from './ChapterMenu.tsx';
import { screenOf } from '../model/screen.ts';
import { ClientWindow } from './ClientWindow.tsx';

/** "跳到下一个选择"最多连续推进这么多步 */
const MAX_SKIP = 500;
const newSeed = () => Math.floor(Math.random() * 1_000_000);

const CLIENT_SHOWN = 'studio.play.client.shown';
/** 章节菜单的解锁记录与进章记录，按工程存在本机浏览器里 */
const progressKey = (dir: string) => `studio.chapters.${dir}`;

function loadProgress(dir: string): Progress {
  try {
    return parseProgress(JSON.parse(localStorage.getItem(progressKey(dir)) ?? 'null'));
  } catch {
    return EMPTY_PROGRESS;
  }
}

interface Started {
  project: KernelProject;
  /** 开始时的内容，用来发现内容后来改过 */
  values: DocValues;
  session: Session;
  play: PlayState;
}

/** 声音的标签：没有文件时带上说明（占位素材是描述） */
const audioLabel = (kind: string, asset: string, media: MediaLookup) => {
  const { name, note } = media(asset);
  return note ? `${kind} ${name}（${note}）` : `${kind} ${name}`;
};

function AudioChip({ label, url }: { label: string; url: string | null }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(
    () => () => {
      audio.current?.pause();
    },
    [],
  );
  const toggle = () => {
    if (!url) return;
    if (!audio.current) {
      audio.current = new Audio(url);
      audio.current.onended = () => setPlaying(false);
    }
    if (playing) audio.current.pause();
    else void audio.current.play();
    setPlaying(!playing);
  };
  return (
    <button
      type="button"
      disabled={!url}
      onClick={toggle}
      className={cn(
        'inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground',
        url ? 'hover:bg-secondary/70' : 'cursor-default opacity-70',
      )}
      title={url ? (playing ? '停止' : '播放') : '还没有素材文件'}
    >
      <Music className="size-3" />
      {label}
      {url && <span className="text-muted-foreground">{playing ? '■' : '▶'}</span>}
    </button>
  );
}

function Placeholder({ children, note }: { children: ReactNode; note?: string }) {
  return (
    <div className="flex h-24 w-full max-w-md flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-3 text-center text-xs text-muted-foreground">
      <span>{children}</span>
      {note && <span className="text-[11px]">{note}</span>}
    </div>
  );
}

/** 试玩记录里的一项 */
function LogLine({
  item,
  ctx,
  media,
  renderModule,
}: {
  item: LogItem;
  ctx: EditorContext;
  media: MediaLookup;
  renderModule(c: Command): string | null | undefined;
}) {
  const { dir } = useProject();
  if (item.t === 'player')
    return <div className="my-2 self-end rounded-lg bg-primary/10 px-3 py-1.5 text-sm text-primary">→ {item.text}</div>;
  if (item.t === 'error')
    return (
      <div className="my-2 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
        运行出错：{item.message}
      </div>
    );
  if (item.t === 'diagnostic')
    return (
      <div className="text-xs text-amber-700 dark:text-amber-400">
        ⚠ {item.diagnostic.message}
        {item.diagnostic.flowId && (
          <a className="ms-2 underline" href={flowHref(dir, item.diagnostic.flowId, item.diagnostic.nodeId)}>
            打开
          </a>
        )}
      </div>
    );

  const c = item.command;
  const flowTitle = (id: string) => ctx.flows.find((f) => f.id === id)?.title || id;
  switch (c.t) {
    case 'flowBegin':
      return (
        <div className="my-3 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          <a href={flowHref(dir, c.flowId)} className="hover:text-primary">
            {flowTitle(c.flowId)}
          </a>
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    case 'flowResume':
      return <div className="my-2 text-center text-xs text-muted-foreground">— 回到 {flowTitle(c.flowId)} —</div>;
    case 'showLine':
      return (
        <div className="py-1 text-sm">
          <span className="font-medium">{c.line.speaker}</span>
          {c.line.face && <span className="text-xs text-muted-foreground">（{c.line.face}）</span>}：{c.line.text}
          {c.line.voice && (
            <span className="ms-2">
              <AudioChip label={audioLabel('配音', c.line.voice, media)} url={media(c.line.voice).url} />
            </span>
          )}
        </div>
      );
    case 'narration':
      return <div className="py-1 text-sm text-muted-foreground">{c.text}</div>;
    case 'playVideo': {
      const url = media(c.asset).url;
      return (
        <div className="py-1.5">
          {url ? (
            <video src={url} controls preload="metadata" className="max-h-64 max-w-md rounded-lg bg-black" />
          ) : (
            <Placeholder note={media(c.asset).note}>［视频］{media(c.asset).name}</Placeholder>
          )}
          {c.caption && (
            <div className="pt-1 text-sm">
              <span className="font-medium">{c.caption.speaker}</span>：{c.caption.text}
            </div>
          )}
        </div>
      );
    }
    case 'showImage':
    case 'setBackground': {
      const url = media(c.asset).url;
      const label = c.t === 'showImage' ? '图片' : '背景';
      return (
        <div className="py-1.5">
          {url ? (
            <img
              src={url}
              alt={media(c.asset).name}
              title={`${label} ${media(c.asset).name}（${c.asset}）`}
              className="max-h-56 max-w-md rounded-lg bg-muted object-contain"
            />
          ) : (
            <Placeholder note={media(c.asset).note}>
              ［{label}］{media(c.asset).name}
            </Placeholder>
          )}
        </div>
      );
    }
    case 'playBgm':
      return (
        <div className="py-0.5">
          {c.asset ? (
            <AudioChip label={audioLabel('音乐', c.asset, media)} url={media(c.asset).url} />
          ) : (
            <span className="text-xs text-muted-foreground">［停止音乐］</span>
          )}
        </div>
      );
    case 'playSfx':
      return (
        <div className="py-0.5">
          <AudioChip label={audioLabel('音效', c.asset, media)} url={media(c.asset).url} />
        </div>
      );
    case 'wait':
      return <div className="text-xs text-muted-foreground">［停顿 {c.seconds} 秒］</div>;
    case 'showChoices':
      return c.prompt ? <div className="pt-2 text-sm font-medium">{c.prompt}</div> : null;
    case 'varChange':
      return (
        <div className="text-xs text-muted-foreground">
          {c.target} {c.delta >= 0 ? '+' : ''}
          {c.delta} → {c.value}
        </div>
      );
    case 'checkpoint':
      return null;
    default: {
      const text = renderModule(c);
      if (text === null) return null;
      return <div className="my-1 text-xs font-medium text-muted-foreground">{text ?? `［${c.t}］`}</div>;
    }
  }
}

function VarRow({
  name,
  value,
  min,
  max,
  onSet,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  onSet(v: number): void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  const commit = () => {
    const v = Number(draft);
    if (draft.trim() === '' || Number.isNaN(v) || v === value) setDraft(String(value));
    else onSet(v);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-2">
      <span className="truncate font-mono text-xs" title={`${name}（${min} ~ ${max}）`}>
        {name}
      </span>
      <Input
        type="number"
        className="h-7 text-right font-mono text-xs md:text-xs"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </div>
  );
}

function Panel({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="border-b px-4 py-3">
      <div className="sticky top-0 z-10 -mx-4 -mt-3 mb-2 flex items-center justify-between border-b bg-background px-4 py-3">
        <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PlayPage({ startFlow }: { startFlow: string | undefined }) {
  const { dir, values, defs, issues, context, portsOf } = useProject();
  const [from, setFrom] = useState(startFlow ?? '');
  const [seed, setSeed] = useState(newSeed);
  const [run, setRun] = useState<Started | null>(null);
  const [forced, setForced] = useState(false);
  const [clientShown, setClientShown] = useState(() => localStorage.getItem(CLIENT_SHOWN) !== '0');
  const toggleClient = (v: boolean) => {
    localStorage.setItem(CLIENT_SHOWN, v ? '1' : '0');
    setClientShown(v);
  };
  const bottom = useRef<HTMLDivElement>(null);
  const media = useMediaLookup(dir, values);
  const ctx = context('');

  // 章节菜单（启用了章节模块的工程）
  const chapterMenu = usesChapterMenu(values);
  const [progress, setProgress] = useState<Progress>(() => loadProgress(dir));
  const [menuOpen, setMenuOpen] = useState(chapterMenu);
  const [clearing, setClearing] = useState(false);
  const saveProgress = (next: Progress) => {
    localStorage.setItem(progressKey(dir), JSON.stringify(next));
    setProgress(next);
  };
  const items = menuItems(values, progress);
  const terms = termsOf(values);
  const resets = resetsBetweenChapters(values);
  const rewinding = rewindSettings(values);

  const flows = flowRefs(values).filter((f) => f.id);
  const entry = asText(manifestOf(values).entry);
  const errors = issues.filter((i) => i.severity === 'error');
  const commandViews = useMemo(
    () => new Map(defs.flatMap((d) => Object.entries(d.editor?.play?.commands ?? {}))),
    [defs],
  );
  const pendingViews = useMemo(
    () => new Map(defs.flatMap((d) => Object.entries(d.editor?.play?.pendings ?? {}))),
    [defs],
  );

  useEffect(() => {
    setFrom(startFlow ?? '');
  }, [startFlow]);
  // 新内容出现时滚到底（scrollIntoView 在新版浏览器里返回 Promise，不能直接当作 effect 的返回值）
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [run?.play.log.length]);

  // 从开局或章节菜单开始的一局：把进章、走完一章记进章节菜单的记录（从某张剧情图开始的调试不记）
  useEffect(() => {
    if (!run || run.session.flow || !chapterMenu) return;
    saveProgress(absorbPlay(loadProgress(dir), run.play, run.session.history));
    // 只跟着这一局的记录变
  }, [run?.play.log]);

  const [buildError, setBuildError] = useState<string | null>(null);
  /** chapterId：从章节菜单选的章，从它的开头小节开始，状态用进章记录（选了清零时用初始值） */
  const start = (nextSeed = seed, chapterId?: string) => {
    const built = buildProject(toRawProject(filesFromDocs(values).files));
    if (!built.project) {
      setBuildError('内容有结构错误，无法开始。先在检查里修正。');
      return;
    }
    setBuildError(null);
    const index = items.findIndex((i) => i.id === chapterId);
    const item = items[index];
    const carry = item && index > 0 && !resets ? progress.carries[item.id] : undefined;
    const session: Session = item?.opening
      ? { seed: nextSeed, start: { flow: item.opening, ...(carry ? { carry } : {}) }, history: [] }
      : { seed: nextSeed, ...(from ? { flow: from } : {}), history: [] };
    setMenuOpen(false);
    setRun({ project: built.project, values, session, play: startPlay(built.project, session) });
  };

  const push = (entries: Entry[]) => {
    if (!run) return;
    let play = run.play;
    for (const e of entries) play = applyEntry(run.project, play, e);
    setRun({ ...run, session: { ...run.session, history: [...run.session.history, ...entries] }, play });
  };

  /** 剧情树上跳回一个走过的选择：从这一章的进章记录开始，重放当时走到这里的操作 */
  const jumpTo = (chapterId: string, key: string) => {
    const path = progress.reach[chapterId]?.[key];
    const opening = items.find((i) => i.id === chapterId)?.opening;
    if (!path || !opening) return;
    const built = buildProject(toRawProject(filesFromDocs(values).files));
    if (!built.project) {
      setBuildError('内容有结构错误，无法开始。先在检查里修正。');
      return;
    }
    setBuildError(null);
    const session: Session = { seed, start: { flow: opening, carry: path.carry }, history: path.entries };
    setMenuOpen(false);
    setRun({ project: built.project, values, session, play: replaySession(built.project, session) });
  };

  const rewind = () => {
    if (!run) return;
    const history = withoutLastDecision(run.session.history);
    if (!history) return;
    const session = { ...run.session, history };
    setRun({ ...run, session, play: replaySession(run.project, session) });
  };

  /** 用最新的内容重放同样的操作 */
  const reload = () => {
    if (!run) return;
    const built = buildProject(toRawProject(filesFromDocs(values).files));
    if (!built.project) {
      setBuildError('内容有结构错误，无法重放。');
      return;
    }
    setRun({ ...run, project: built.project, values, play: replaySession(built.project, run.session) });
  };

  /** 连续"继续"，直到需要做选择或结束 */
  const skipToDecision = () => {
    if (!run) return;
    let play = run.play;
    const added: Entry[] = [];
    for (let i = 0; i < MAX_SKIP && play.state?.pending?.kind === 'advance' && !play.error; i++) {
      const e: Entry = { t: 'action', action: { t: 'advance' }, label: '' };
      play = applyEntry(run.project, play, e);
      added.push(e);
    }
    setRun({ ...run, session: { ...run.session, history: [...run.session.history, ...added] }, play });
  };

  const state = run?.play.state ?? null;
  /** 回溯：停在坏结局时回到哪里 */
  const failTarget =
    run && state?.pending?.kind === 'finished' && !run.play.error
      ? (run.project.service<RewindService>('rewind')?.target(state) ?? null)
      : null;
  const back = failTarget
    ? {
        label: failTarget.kind === 'choice' ? '回到上一个选择' : `回到这一${terms.chapter}的开头`,
        run: () => {
          if (!run) return;
          const session = { ...run.session, history: rewindHistory(run.session.history, run.play, failTarget) };
          setRun({ ...run, session, play: replaySession(run.project, session) });
        },
      }
    : null;
  const view =
    run && state && !run.play.error ? pendingView(state, run.play.last, ctx, (k) => pendingViews.get(k)) : null;

  // 回车 = 继续
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (state?.pending?.kind === 'advance' && !run?.play.error) {
        e.preventDefault();
        push([{ t: 'action', action: { t: 'advance' }, label: '' }]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const where = position(state);
  const variables = run ? [...run.project.variables.values()] : [];
  const flags = Object.entries(state?.flags ?? {}).flatMap(([owner, f]) =>
    Object.entries(f).map(([k, v]) => [owner ? `${owner}.${k}` : k, v] as const),
  );
  const stale = run !== null && run.values !== values;
  const scene = useMemo(() => sceneOf(run?.play.log ?? []), [run?.play.log]);

  const menuNode =
    chapterMenu && (menuOpen || !run) ? (
      <ChapterMenu
        title={asText(manifestOf(values).name) || '章节'}
        items={items}
        chapterTerm={terms.chapter}
        onPick={(id) => start(seed, id)}
        {...(run ? { onClose: () => setMenuOpen(false) } : {})}
        {...(rewinding.on
          ? {
              tree: {
                sections: (id: string) => chapterTree(values, portsOf, id, progress),
                jumpable: (id: string) => canJump(values, progress, id, rewinding.jump),
                jumpHint:
                  rewinding.jump === 'allCleared'
                    ? '全部通关后，可以从走过的选择重选。'
                    : `走完这一${terms.chapter}后，可以从走过的选择重选。`,
                unexplored: rewinding.unexplored,
                sectionTerm: terms.section,
                onJump: jumpTo,
              },
            }
          : {})}
      />
    ) : null;

  const startForm = (
    <div className="flex flex-col gap-1">
      <Field label="从哪里开始">
        <Choice
          value={from}
          empty={
            entry ? `开局（${flowLabel(flows.find((f) => f.id === entry)?.flow ?? {}, entry)}）` : '开局（由模块驱动）'
          }
          options={flows.map((f) => ({ value: f.id, label: flowLabel(f.flow, f.id) }))}
          onChange={setFrom}
        />
      </Field>
      <Field label="随机种子" hint="同样的种子和选择，结果完全相同">
        <div className="flex gap-1.5">
          <Input
            type="number"
            className="font-mono"
            value={seed}
            onChange={(e) => setSeed(Number(e.target.value) || 0)}
          />
          <Button variant="outline" size="icon" title="换一个" onClick={() => setSeed(newSeed())}>
            <Shuffle />
          </Button>
        </div>
      </Field>
    </div>
  );

  if (!run)
    return (
      <div className="mx-auto max-w-xl px-6 py-8">
        <h1 className="mb-4 text-xl font-semibold">试玩</h1>
        {startForm}
        {errors.length > 0 && !forced ? (
          <div className="mt-4 rounded-xl border border-destructive/40 p-4">
            <p className="mb-2 text-sm text-destructive">
              内容还有 {errors.length} 个错误，试玩结果可能不对，建议先修正：
            </p>
            <IssueList dir={dir} issues={errors.slice(0, 8)} />
            <div className="flex gap-2">
              <a href={checkHref(dir)}>
                <Button size="sm">去检查</Button>
              </a>
              <Button size="sm" variant="outline" onClick={() => setForced(true)}>
                仍然试玩
              </Button>
            </div>
          </div>
        ) : (
          <Button className="mt-2" onClick={() => start()}>
            <Play />
            开始
          </Button>
        )}
        {buildError && <p className="mt-3 text-sm text-destructive">{buildError}</p>}
        {chapterMenu && (
          <div className="mt-6 rounded-xl border p-4 text-sm">
            <p className="mb-2">这个工程启用了章节模块：可以在模拟窗口里选已解锁的{terms.chapter}开始。</p>
            {!clientShown && (
              <Button size="sm" variant="outline" onClick={() => toggleClient(true)}>
                <AppWindow />
                打开模拟窗口
              </Button>
            )}
          </div>
        )}
        {chapterMenu && clientShown && (
          <ClientWindow
            screen={screenOf(values)}
            title={asText(manifestOf(values).name) || '模拟客户端'}
            storageKey={`studio.play.client.${dir}`}
            scene={sceneOf([])}
            media={media}
            controls={{ view: null, advancing: false, error: null, act: () => undefined, restart: () => start() }}
            overlay={menuNode}
            onClose={() => toggleClient(false)}
          />
        )}
      </div>
    );

  const play = run.play;
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-h-0 flex-col">
        {stale && (
          <div className="flex items-center gap-3 border-b bg-amber-500/10 px-6 py-2 text-xs text-amber-800 dark:text-amber-300">
            内容在试玩开始后改过了。
            <Button variant="outline" size="xs" onClick={reload}>
              用最新内容重放
            </Button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <div className="mx-auto flex max-w-2xl flex-col">
            {play.log.map((item, i) => (
              <LogLine
                key={i}
                item={item}
                ctx={ctx}
                media={media}
                renderModule={(c) => {
                  const f = commandViews.get(c.t);
                  return f ? f(c as unknown as Record<string, unknown>, ctx) : undefined;
                }}
              />
            ))}
            <div ref={bottom} />
          </div>
        </div>
        <div className="border-t bg-background px-6 py-3">
          <div className="mx-auto max-w-2xl">
            {play.error ? (
              <p className="text-sm text-destructive">
                试玩停在了出错的地方。修正内容后点"用最新内容重放"，或回到上一个选择。
              </p>
            ) : view && 'finished' in view ? (
              <div className="flex items-center gap-3">
                <Badge variant={back ? 'destructive' : 'default'}>{back ? '坏结局' : '周目结束'}</Badge>
                {back && (
                  <Button size="sm" onClick={back.run}>
                    <Undo2 />
                    {back.label}
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => start()}>
                  <RotateCcw />
                  再玩一次
                </Button>
              </div>
            ) : view && 'unknown' in view ? (
              <p className="text-sm text-destructive">试玩还不支持等待类型 {view.unknown}。</p>
            ) : view ? (
              <div className="flex flex-col gap-2">
                {view.prompt && state?.pending?.kind !== 'advance' && (
                  <p className="text-xs text-muted-foreground">{view.prompt}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {view.options.map((o, i) => (
                    <Button
                      key={i}
                      variant={state?.pending?.kind === 'advance' ? 'default' : 'outline'}
                      size="sm"
                      title={o.hint}
                      onClick={() =>
                        push([
                          { t: 'action', action: o.action, label: state?.pending?.kind === 'advance' ? '' : o.label },
                        ])
                      }
                    >
                      {o.label}
                      {o.hint && <span className="text-xs text-muted-foreground">{o.hint}</span>}
                    </Button>
                  ))}
                  {'timing' in view && view.timing?.timer !== undefined && (
                    <Button
                      variant="ghost"
                      size="sm"
                      title={`限时 ${view.timing.timer} 秒；模拟窗口里会倒计时，这里直接当作时间到了`}
                      onClick={() => push([{ t: 'action', action: { t: 'timeout' }, label: '超时' }])}
                    >
                      <Timer />
                      让它超时
                    </Button>
                  )}
                  {state?.pending?.kind === 'advance' && (
                    <Button variant="ghost" size="sm" onClick={skipToDecision}>
                      <SkipForward />
                      跳到下一个选择
                    </Button>
                  )}
                  {!view.options.length && <span className="text-sm text-muted-foreground">（没有可选的操作）</span>}
                </div>
                {state?.pending?.kind === 'advance' && <p className="text-xs text-muted-foreground">按回车继续</p>}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <aside className="overflow-y-auto border-l border-border bg-background">
        <Panel title="试玩">
          {startForm}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => start()}>
              <RotateCcw />
              重新开始
            </Button>
            <Button size="sm" variant="outline" disabled={!hasDecision(run.session.history)} onClick={rewind}>
              <Undo2 />
              回到上一个选择
            </Button>
            <Button
              size="sm"
              variant={clientShown ? 'secondary' : 'outline'}
              title="可拖动的窗口，按工程的画面尺寸显示游戏画面"
              onClick={() => toggleClient(!clientShown)}
            >
              <AppWindow />
              {clientShown ? '收起模拟窗口' : '模拟窗口'}
            </Button>
          </div>
        </Panel>
        {chapterMenu && (
          <Panel title={`各${terms.chapter}进度`}>
            <ol className="flex flex-col gap-0.5 text-xs">
              {items.map((i) => (
                <li key={i.id} className="flex justify-between gap-2">
                  <span className={i.unlocked ? '' : 'text-muted-foreground'}>{i.label}</span>
                  <span className="text-muted-foreground">
                    {i.cleared ? '已走完' : i.unlocked ? '已解锁' : '未解锁'}
                    {i.id in progress.carries ? ` · 有进${terms.chapter}记录` : ''}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-1.5 text-xs text-muted-foreground">
              进入下一{terms.chapter}时{resets ? '全部清零' : '数值、开关、看过的剧情都带过去'}
              （在设置的章节模块里改）。记录存在本机浏览器里。
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  toggleClient(true);
                  setMenuOpen(true);
                }}
              >
                <BookOpen />选{terms.chapter}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setClearing(true)}>
                清空记录
              </Button>
            </div>
          </Panel>
        )}
        <Panel title="当前位置">
          {where ? (
            <a
              href={flowHref(dir, where.flowId, where.nodeId)}
              className="flex items-center gap-1 text-sm text-primary hover:underline"
            >
              {ctx.flows.find((f) => f.id === where.flowId)?.title || where.flowId} / {where.nodeId}
              <ExternalLink className="size-3" />
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">
              {state?.phase.k === 'finished' ? '已结束' : '不在剧情图里（由模块安排下一步）'}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            已做 {run.session.history.filter((e) => e.t === 'action').length} 步 · 种子 {run.session.seed}
          </p>
        </Panel>
        <Panel title={`变量（${variables.length}）`}>
          {variables.length ? (
            <div className="flex flex-col gap-1.5">
              {variables.map((v) => (
                <VarRow
                  key={v.key}
                  name={v.key}
                  min={v.min}
                  max={v.max}
                  value={state?.vars[v.key] ?? v.initial}
                  onSet={(value) => push([{ t: 'setVar', key: v.key, value }])}
                />
              ))}
              <p className="text-xs text-muted-foreground">改了的值算作一步，回到上一个选择时一起撤回。</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">没有数值变量。</p>
          )}
        </Panel>
        <Panel title={`开关（${flags.length}）`}>
          {flags.length ? (
            <div className="flex flex-col gap-0.5 font-mono text-xs">
              {flags.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2">
                  <span className="truncate">{k}</span>
                  <span>{String(v)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">还没有设置开关。</p>
          )}
        </Panel>
        <Panel title="模块状态">
          {state && Object.keys(state.modules).length ? (
            <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-[11px] leading-snug">
              {JSON.stringify(state.modules, null, 1)}
            </pre>
          ) : (
            <p className="text-sm text-muted-foreground">没有。</p>
          )}
        </Panel>
        {asList(state?.choices).length > 0 && (
          <Panel title={`做过的选择（${state?.choices.length ?? 0}）`}>
            <ol className="flex list-decimal flex-col gap-0.5 ps-4 text-xs">
              {state?.choices.map((c) => (
                <li key={c.point}>
                  <a className="hover:text-primary" href={flowHref(dir, c.flowId, c.nodeId)}>
                    {c.flowId} / {c.nodeId}：
                    {c.timedOut
                      ? c.chosen >= 0
                        ? `超时，当作选项 ${c.chosen + 1}`
                        : '超时，走超时出口'
                      : `选项 ${c.chosen + 1}`}
                  </a>
                </li>
              ))}
            </ol>
          </Panel>
        )}
        <Panel title="说明">
          <p className="text-xs text-muted-foreground">
            试玩不写存档，也不影响工程文件。{asRecord(ctx.configs).calendar ? '日历工程会从第 1 天开始。' : ''}
          </p>
        </Panel>
      </aside>
      {clientShown && (
        <ClientWindow
          screen={screenOf(values)}
          title={asText(manifestOf(values).name) || '模拟客户端'}
          storageKey={`studio.play.client.${dir}`}
          scene={scene}
          media={media}
          controls={{
            view,
            advancing: state?.pending?.kind === 'advance',
            error: play.error,
            act: (action, label) =>
              push([{ t: 'action', action, label: state?.pending?.kind === 'advance' ? '' : label }]),
            restart: () => (chapterMenu ? setMenuOpen(true) : start()),
            back,
          }}
          {...(chapterMenu
            ? {
                actions: (
                  <button
                    type="button"
                    className="rounded p-1 hover:bg-background"
                    title={`选${terms.chapter}`}
                    onClick={() => setMenuOpen(!menuOpen)}
                  >
                    <BookOpen className="size-3.5" />
                  </button>
                ),
                overlay: menuNode,
              }
            : {})}
          onClose={() => toggleClient(false)}
        />
      )}
      <Confirm
        open={clearing}
        title={`清空各${terms.chapter}的记录？`}
        description={`解锁记录和进${terms.chapter}记录都会删掉，只剩第一${terms.chapter}可选。只影响本机浏览器里的试玩，不改工程文件。`}
        action="清空"
        onConfirm={() => saveProgress(EMPTY_PROGRESS)}
        onClose={() => setClearing(false)}
      />
    </div>
  );
}
