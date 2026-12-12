/**
 * 画布页的浮动试玩窗口：从选中的节点（或这张剧情图的开头）开始播，窗口比例照工程的画面尺寸。
 * 内容改了会自动用最新内容重放同样的操作，边改边看。不写存档，也不改工程文件。
 * 给了 scope 时只预览这些剧情图里的节点：下一步要进入别的剧情图时先停下来问，同意后这一轮不再问。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Action, Project as KernelProject } from '@studio/kernel';
import { buildProject } from '@studio/project/build';
import { filesFromDocs, toRawProject } from '@studio/project/files';
import {
  applyEntry,
  leavesScope,
  pendingView,
  replaySession,
  sceneOf,
  startPlay,
  type Entry,
  type PlayState,
  type Session,
} from '../model/play.ts';
import { flowLabel, findFlow } from '../model/project.ts';
import { screenOf } from '../model/screen.ts';
import { ClientWindow } from '../pages/ClientWindow.tsx';
import { useProject } from './context.ts';
import { useMediaLookup } from './media.ts';

const newSeed = () => Math.floor(Math.random() * 1_000_000);
/** 内容改了以后等这么久再重放，免得每敲一个字都重算 */
const REPLAY_DELAY = 300;

export function CanvasPlayer({
  flowId,
  startNode,
  startKey,
  scope,
  onClose,
}: {
  /** 只预览这些剧情图（如小节画布只给本图）；不给则不限 */
  scope?: readonly string[];
  flowId: string;
  startNode: string | undefined;
  /** 变了就重新开始（再点一次"预览"） */
  startKey: number;
  onClose(): void;
}) {
  const { dir, values, defs, context } = useProject();
  const media = useMediaLookup(dir, values);
  const ctx = context('');
  const pendingViews = useMemo(
    () => new Map(defs.flatMap((d) => Object.entries(d.editor?.play?.pendings ?? {}))),
    [defs],
  );
  const project = useRef<KernelProject | null>(null);
  const session = useRef<Session>({ seed: 0, flow: flowId, history: [] });
  const [play, setPlay] = useState<PlayState | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  /** 下一步会走出画布：先算好结果，等确认后再用；atStart 表示一开始就直接进了别的图 */
  const [held, setHeld] = useState<{ next: PlayState; entry?: Entry; flow: string; atStart: boolean } | null>(null);
  /** 这一轮已经同意走出画布 */
  const allowed = useRef(false);
  const outside = (next: PlayState, from: number) => (scope && !allowed.current ? leavesScope(next, from, scope) : null);

  /** 用最新内容重新编译，并按 session 重放 */
  const replay = () => {
    const built = buildProject(toRawProject(filesFromDocs(values).files));
    if (!built.project) {
      setBuildError('内容有结构错误，暂时无法预览。先在检查里修正。');
      return;
    }
    setBuildError(null);
    project.current = built.project;
    setHeld(null);
    // 一步一步重放；改了内容后某一步走出了画布，就停在那一步之前问
    let next = startPlay(built.project, session.current);
    const flow = outside(next, 0);
    if (flow) {
      // 一开始就进了别的剧情图（如从跳转节点开始）：先问，不显示
      setPlay(null);
      setHeld({ next: replaySession(built.project, session.current), flow, atStart: true });
      return;
    }
    const history = session.current.history;
    for (let i = 0; i < history.length; i++) {
      const entry = history[i] as Entry;
      const after = applyEntry(built.project, next, entry);
      const out = outside(after, next.log.length);
      if (out) {
        session.current = { ...session.current, history: history.slice(0, i) };
        setHeld({ next: after, entry, flow: out, atStart: false });
        break;
      }
      next = after;
    }
    setPlay(next);
  };

  // 打开或再点"预览"：换种子，从选中的节点重新开始
  useEffect(() => {
    session.current = { seed: newSeed(), flow: flowId, ...(startNode ? { node: startNode } : {}), history: [] };
    allowed.current = false;
    replay();
    // 只在重新开始时跑（replay 每次渲染都是新函数，不放进依赖）
  }, [startKey, flowId, startNode]);

  // 内容改了：同样的操作用新内容重放
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(replay, REPLAY_DELAY);
    return () => clearTimeout(t);
    // 只跟着内容变
  }, [values]);

  const act = (action: Action, label: string) => {
    if (!play || !project.current || held) return;
    const entry: Entry = { t: 'action', action, label: play.state?.pending?.kind === 'advance' ? '' : label };
    const next = applyEntry(project.current, play, entry);
    const flow = outside(next, play.log.length);
    if (flow) {
      setHeld({ next, entry, flow, atStart: false });
      return;
    }
    session.current = { ...session.current, history: [...session.current.history, entry] };
    setPlay(next);
  };
  /** 同意走出画布：用算好的结果，这一轮不再问 */
  const goOn = () => {
    if (!held) return;
    allowed.current = true;
    if (held.entry) session.current = { ...session.current, history: [...session.current.history, held.entry] };
    setPlay(held.next);
    setHeld(null);
  };
  const restart = () => {
    session.current = { ...session.current, seed: newSeed(), history: [] };
    allowed.current = false;
    replay();
  };

  const state = play?.state ?? null;
  const view = play && state && !play.error ? pendingView(state, play.last, ctx, (k) => pendingViews.get(k)) : null;
  const scene = useMemo(() => sceneOf(play?.log ?? []), [play?.log]);
  const flowTitle = flowLabel(findFlow(values, flowId)?.flow ?? {}, flowId);
  const from = startNode ? `${flowTitle} / ${startNode}` : flowTitle;
  const heldTitle = held ? flowLabel(findFlow(values, held.flow)?.flow ?? {}, held.flow) : '';

  return (
    <ClientWindow
      screen={screenOf(values)}
      title={`预览：${from}`}
      storageKey={`studio.canvas.client.${dir}`}
      scene={scene}
      media={media}
      controls={{
        view,
        advancing: state?.pending?.kind === 'advance',
        error: buildError ?? play?.error ?? null,
        act,
        restart,
      }}
      actions={
        <button type="button" className="rounded p-1 hover:bg-background" title="从头再播" onClick={restart}>
          <RotateCcw className="size-3.5" />
        </button>
      }
      {...(held
        ? {
            overlay: (
              <LeaveConfirm
                target={heldTitle}
                atStart={held.atStart}
                onContinue={goOn}
                onStay={held.atStart ? onClose : () => setHeld(null)}
              />
            ),
          }
        : {})}
      anchor="left"
      onClose={onClose}
    />
  );
}

/** 走出画布前的确认，盖在画面上；字号跟着画面缩放（em） */
function LeaveConfirm({
  target,
  atStart,
  onContinue,
  onStay,
}: {
  target: string;
  atStart: boolean;
  onContinue(): void;
  onStay(): void;
}) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center bg-black/70 px-[8%]"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex flex-col gap-[0.8em] rounded-[0.6em] border border-white/25 bg-neutral-900 p-[1em] text-center">
        <div className="text-[0.9em]">{atStart ? `这里会直接进入「${target}」` : `接下来要进入「${target}」`}</div>
        <div className="text-[0.75em] text-white/70">它不在这张画布里。继续预览别的剧情图吗？</div>
        <div className="flex justify-center gap-[0.6em]">
          <button
            type="button"
            className="rounded-[0.4em] border border-white/40 px-[0.9em] py-[0.3em] text-[0.8em] hover:bg-white/20"
            onClick={onContinue}
          >
            继续预览
          </button>
          <button
            type="button"
            className="rounded-[0.4em] px-[0.9em] py-[0.3em] text-[0.8em] text-white/70 hover:bg-white/10"
            onClick={onStay}
          >
            {atStart ? '关闭预览' : '留在这张画布'}
          </button>
        </div>
      </div>
    </div>
  );
}
