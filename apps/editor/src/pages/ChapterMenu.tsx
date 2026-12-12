/**
 * 模拟窗口里的章节菜单（EDITOR_PLAN 第 11.3 节）：已解锁的章可选，没解锁的锁着；
 * 选的章后面还有记录时先提示"后续进度会被覆盖"。字号跟着画面缩放（em）。
 * 启用回溯时（第 13 节），点进一章就是这一章的剧情树：可以从开头开始，或从走过的选择重选。
 */
import { useState } from 'react';
import { ArrowLeft, Check, Lock, X } from 'lucide-react';
import { cn } from '@studio/ui/lib/utils';
import type { MenuItem, TreeSection } from '../model/chapter-progress.ts';

export interface TreeProps {
  /** 这一章的剧情树 */
  sections(chapterId: string): TreeSection[];
  /** 这一章能不能在树上跳回 */
  jumpable(chapterId: string): boolean;
  /** 跳不了时的说明 */
  jumpHint: string;
  unexplored: 'lock' | 'text' | 'hide';
  /** 小的一层的叫法（节 / 场） */
  sectionTerm: string;
  onJump(chapterId: string, key: string): void;
}

type Asking = { item: MenuItem; key?: string; label: string };

const btn = 'rounded-[0.4em] border border-white/40 px-[0.9em] py-[0.3em] text-[0.8em] hover:bg-white/20';

export function ChapterMenu({
  title,
  items,
  chapterTerm,
  onPick,
  onClose,
  tree,
}: {
  title: string;
  items: MenuItem[];
  chapterTerm: string;
  onPick(id: string): void;
  /** 没有时不显示关闭按钮（还没开始玩） */
  onClose?: () => void;
  /** 启用回溯时给 */
  tree?: TreeProps;
}) {
  const [asking, setAsking] = useState<Asking | null>(null);
  const [opened, setOpened] = useState<MenuItem | null>(null);
  /** 从开头（key 为空）或某个选择开始；后面还有记录时先问 */
  const begin = (item: MenuItem, key?: string, label = `从${item.label}开始`) => {
    if (item.overwrites) setAsking({ item, ...(key ? { key } : {}), label });
    else if (key) tree?.onJump(item.id, key);
    else onPick(item.id);
  };
  const pick = (item: MenuItem) => {
    if (!item.unlocked) return;
    if (tree) setOpened(item);
    else begin(item);
  };

  return (
    <div
      className="client-menu absolute inset-0 flex flex-col bg-black/85 px-[7%] pt-[8%] pb-[5%] backdrop-blur-sm"
      onClick={(e) => e.stopPropagation()}
    >
      {onClose && (
        <button
          type="button"
          className="absolute top-[0.6em] right-[0.6em] rounded-full p-[0.3em] text-white/70 hover:bg-white/15 hover:text-white"
          title="回到游戏"
          onClick={onClose}
        >
          <X className="size-[1.1em]" />
        </button>
      )}
      {opened && tree ? (
        <TreeView item={opened} tree={tree} onBack={() => setOpened(null)} onBegin={begin} />
      ) : (
        <>
          <div className="mb-[0.3em] text-center text-[1.25em] font-semibold tracking-wide">{title}</div>
          <div className="mb-[1em] text-center text-[0.75em] text-white/60">选择从哪一{chapterTerm}开始</div>
          <div className="flex min-h-0 flex-1 flex-col gap-[0.5em] overflow-y-auto">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!item.unlocked}
                title={item.unlocked ? (tree ? `打开${item.label}的剧情树` : `从${item.label}开始`) : `走完上一${chapterTerm}后解锁`}
                className={cn(
                  'flex items-center gap-[0.6em] rounded-[0.5em] border px-[0.8em] py-[0.55em] text-left transition-colors',
                  item.unlocked
                    ? 'border-white/35 bg-white/5 hover:border-white/70 hover:bg-white/15'
                    : 'cursor-not-allowed border-white/10 text-white/35',
                )}
                onClick={() => pick(item)}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[0.9em] font-medium">{item.label}</span>
                  {item.summary && item.unlocked && (
                    <span className="truncate text-[0.7em] text-white/60">{item.summary}</span>
                  )}
                </span>
                {!item.unlocked ? (
                  <Lock className="size-[0.95em] shrink-0" />
                ) : item.cleared ? (
                  <Check className="size-[0.95em] shrink-0 text-emerald-300" aria-label="已走完" />
                ) : null}
              </button>
            ))}
          </div>
        </>
      )}

      {asking && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70 px-[8%]">
          <div className="flex flex-col gap-[0.8em] rounded-[0.6em] border border-white/25 bg-neutral-900 p-[1em] text-center">
            <div className="text-[0.9em]">{asking.label}？</div>
            <div className="text-[0.75em] text-white/70">往下玩时，后面各{chapterTerm}的进度会被覆盖。</div>
            <div className="flex justify-center gap-[0.6em]">
              <button
                type="button"
                className={btn}
                onClick={() => {
                  if (asking.key) tree?.onJump(asking.item.id, asking.key);
                  else onPick(asking.item.id);
                  setAsking(null);
                }}
              >
                开始
              </button>
              <button
                type="button"
                className="rounded-[0.4em] px-[0.9em] py-[0.3em] text-[0.8em] text-white/70 hover:bg-white/10"
                onClick={() => setAsking(null)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 一章的剧情树：按节列出选择，选过的选项亮起，没走过的按设置显示"？"、文字或不显示 */
function TreeView({
  item,
  tree,
  onBack,
  onBegin,
}: {
  item: MenuItem;
  tree: TreeProps;
  onBack(): void;
  onBegin(item: MenuItem, key?: string, label?: string): void;
}) {
  const sections = tree.sections(item.id);
  const jumpable = tree.jumpable(item.id);
  const hidden = tree.unexplored === 'hide';
  return (
    <>
      <div className="mb-[0.6em] flex items-center gap-[0.4em]">
        <button type="button" className="rounded-full p-[0.25em] text-white/70 hover:bg-white/15" title="返回" onClick={onBack}>
          <ArrowLeft className="size-[1em]" />
        </button>
        <span className="text-[1.05em] font-semibold">{item.label}</span>
      </div>
      <button type="button" className={cn(btn, 'mb-[0.7em] self-start')} onClick={() => onBegin(item)}>
        从开头开始
      </button>
      {!jumpable && <div className="mb-[0.5em] text-[0.7em] text-white/55">{tree.jumpHint}</div>}
      <div className="flex min-h-0 flex-1 flex-col gap-[0.7em] overflow-y-auto pe-[0.2em]">
        {sections.map((s) => (
          <div key={s.id} className="flex flex-col gap-[0.35em]">
            <div className="text-[0.72em] text-white/55">{s.label}</div>
            {s.choices.map((c) => {
              const shown = c.options.filter((o) => o.explored || !hidden);
              const canJump = jumpable && c.reached;
              return (
                <div key={c.key} className="rounded-[0.45em] border border-white/15 bg-white/5 px-[0.6em] py-[0.45em]">
                  <div className="flex items-center gap-[0.4em]">
                    <span className="flex-1 text-[0.78em] font-medium">{c.prompt}</span>
                    {canJump && (
                      <button
                        type="button"
                        className="rounded-[0.35em] border border-amber-300/60 px-[0.5em] py-[0.1em] text-[0.68em] text-amber-200 hover:bg-amber-300/15"
                        onClick={() => onBegin(item, c.key, `回到"${c.prompt.replace(/[？?]$/, '')}"重选`)}
                      >
                        从这里重选
                      </button>
                    )}
                  </div>
                  <div className="mt-[0.3em] flex flex-wrap gap-[0.3em]">
                    {shown.map((o) => (
                      <span
                        key={o.index}
                        className={cn(
                          'inline-flex items-center gap-[0.25em] rounded-[0.35em] px-[0.45em] py-[0.1em] text-[0.7em]',
                          o.explored ? 'bg-emerald-400/20 text-emerald-100' : 'bg-white/5 text-white/40',
                        )}
                      >
                        {o.explored || tree.unexplored === 'text' ? (
                          o.text
                        ) : (
                          <>
                            <Lock className="size-[0.85em]" />？
                          </>
                        )}
                      </span>
                    ))}
                    {!shown.length && <span className="text-[0.7em] text-white/40">还没有走过</span>}
                  </div>
                </div>
              );
            })}
            {s.ends
              .filter((e) => e.reached || !hidden)
              .map((e) => (
                <div key={e.key} className={cn('text-[0.7em]', e.reached ? 'text-rose-200' : 'text-white/35')}>
                  {e.reached || tree.unexplored === 'text' ? `结局：${e.title}` : '结局：？'}
                  {e.reached && ' ✓'}
                </div>
              ))}
            {!s.choices.length && !s.ends.length && <div className="text-[0.7em] text-white/35">（这一{tree.sectionTerm}没有选择）</div>}
          </div>
        ))}
      </div>
    </>
  );
}
