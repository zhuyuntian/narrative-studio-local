/**
 * 画布页左侧的树：章 → 小节 → 节点，每层可折叠（工程没写章列表时只有 剧情图 → 节点 两层）。
 * 点章打开章画布（里面是小节卡片），点小节打开小节的画布；点节点在画布上选中并居中（别的剧情图的节点先打开那张画布）。
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { BookOpen, ChevronRight, FolderOpen, Plus, Workflow } from 'lucide-react';
import { asText } from '@studio/kernel';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import { addChapter, chapterEdit, freeChapterId, groupFlows, ordinal, termsOf } from '../model/chapters.ts';
import { nodeOrder, nodesOf } from '../model/flow-ops.ts';
import { flowLabel, flowRefs, hasTitle, manifestOf, type FlowRef, type Raw } from '../model/project.ts';
import { chapterHref, flowHref } from '../route.ts';
import { useProject } from './context.ts';
import { NewFlowForm } from './NewFlowForm.tsx';

const openKey = (dir: string) => `studio.flowtree.${dir}`;

function loadOpen(dir: string): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(openKey(dir)) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function FlowTree({
  flowId,
  chapterId,
  selection,
  onPick,
  bounded = false,
}: {
  /** 正在编辑的剧情图（小节画布） */
  flowId?: string;
  /** 正在看的章（章画布） */
  chapterId?: string;
  selection: readonly string[];
  /** 点了当前剧情图里的节点 */
  onPick(nodeId: string): void;
  /** 小节画布里为下面的节点库留出固定空间 */
  bounded?: boolean;
}) {
  const { dir, values } = useProject();
  const [creating, setCreating] = useState<'flow' | 'chapter' | null>(null);
  /** 在哪一章里新建小节 */
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  /** 用户展开 / 折叠过的项（章的键带 ch: 前缀）；没动过的：章都展开，小节只展开当前这张 */
  const [open, setOpen] = useState(() => loadOpen(dir));
  const flows = flowRefs(values);
  const groups = groupFlows(values);
  const terms = termsOf(values);
  const untitled = flows.filter((f) => !hasTitle(f.flow)).length;
  const isOpen = (key: string) => open[key] ?? (key === 'panel:' || key.startsWith('ch:') || key === flowId);
  const toggle = (key: string) => {
    const next = { ...open, [key]: !isOpen(key) };
    setOpen(next);
    localStorage.setItem(openKey(dir), JSON.stringify(next));
  };
  const row = (f: FlowRef, place?: string) => (
    <FlowRow
      key={`${f.path}#${f.index}`}
      flowRef={f}
      place={place}
      current={f.id === flowId}
      expanded={isOpen(f.id)}
      onToggle={() => toggle(f.id)}
      selection={selection}
      onPick={onPick}
    />
  );
  const hasChapters = groups.chapters.length > 0;
  const expanded = isOpen('panel:');
  const title = hasChapters ? `${terms.chapter}与${terms.section}` : '剧情图';

  return (
    <div className={cn('flex min-h-0 flex-col', bounded ? 'shrink-0' : 'flex-1', bounded && expanded && 'h-[45%]')}>
      <h3 className="shrink-0 text-xs font-semibold tracking-wide text-sidebar-foreground/70">
        <button
          type="button"
          className="flex w-full items-center gap-1 rounded px-1 py-1 text-start hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={`${expanded ? '收起' : '展开'}${title}`}
          aria-expanded={expanded}
          onClick={() => toggle('panel:')}
        >
          <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', expanded && 'rotate-90')} />
          {title}
          {untitled > 0 && (
            <span className="ms-auto font-normal" title="标题用来在列表、章节地图、试玩里显示；在属性面板里补">
              {untitled} 张还没有标题
            </span>
          )}
        </button>
      </h3>
      {expanded && (
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <nav className="mt-2 mb-2 flex flex-col gap-0.5">
            {!hasChapters && flows.map((f) => row(f))}
            {groups.chapters.map((g) => (
              <ChapterBlock
                key={g.chapter.id || g.index}
                title={`${ordinal(terms.chapter, g.index)} ${g.chapter.title}`}
                hint={g.chapter.summary || `打开${terms.chapter}画布`}
                href={chapterHref(dir, g.chapter.id)}
                current={g.chapter.id === chapterId}
                count={`${g.sections.length} ${terms.section}`}
                expanded={isOpen(`ch:${g.chapter.id}`)}
                onToggle={() => toggle(`ch:${g.chapter.id}`)}
              >
                {g.sections.map((f, i) => row(f, ordinal(terms.section, i)))}
                {creatingIn === g.chapter.id ? (
                  <div className="my-1 rounded-lg border bg-background p-2.5">
                    <NewFlowForm chapterId={g.chapter.id} onDone={() => setCreatingIn(null)} />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-start text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    onClick={() => setCreatingIn(g.chapter.id)}
                  >
                    <Plus className="size-3" />
                    新建{terms.section}
                  </button>
                )}
              </ChapterBlock>
            ))}
            {hasChapters && groups.loose.length > 0 && (
              <ChapterBlock
                title={`未分${terms.chapter}`}
                hint={`不属于任何${terms.chapter}的${terms.section}，不编号`}
                count={`${groups.loose.length} 张`}
                expanded={isOpen('ch:')}
                onToggle={() => toggle('ch:')}
                muted
              >
                {groups.loose.map((f) => row(f))}
              </ChapterBlock>
            )}
          </nav>
          {creating === 'flow' ? (
            <div className="rounded-lg border bg-background p-3">
              <NewFlowForm onDone={() => setCreating(null)} />
            </div>
          ) : creating === 'chapter' ? (
            <NewChapterForm onDone={() => setCreating(null)} />
          ) : (
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                title={`新建一${terms.chapter}，在${terms.chapter}画布里加${terms.section}`}
                onClick={() => setCreating('chapter')}
              >
                <Plus />
                新建{terms.chapter}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                title={hasChapters ? `新建一个不属于任何${terms.chapter}的${terms.section}` : undefined}
                onClick={() => setCreating('flow')}
              >
                <Plus />
                {hasChapters ? `未分${terms.chapter}` : '新建剧情图'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 新建一章：只填章名，标识自动生成；建好后打开章画布 */
export function NewChapterForm({ onDone }: { onDone(): void }) {
  const { dir, values, store } = useProject();
  const terms = termsOf(values);
  const [title, setTitle] = useState('');
  const index = groupFlows(values).chapters.length;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name) return;
    const id = freeChapterId(manifestOf(store.values()));
    store.apply(
      `新建${terms.chapter}`,
      chapterEdit(store.values(), (m) => addChapter(m, { id, title: name })),
    );
    onDone();
    window.location.hash = chapterHref(dir, id);
  };
  return (
    <form onSubmit={submit} className="rounded-lg border bg-background p-3">
      <p className="mb-2 text-xs text-muted-foreground">
        {ordinal(terms.chapter, index)}的{terms.chapter}名（"{ordinal(terms.chapter, index)}"会自动编号，不用写）
      </p>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：接头" autoFocus />
      <div className="mt-2 flex gap-2">
        <Button type="submit" size="sm" disabled={!title.trim()}>
          新建并打开
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          取消
        </Button>
      </div>
    </form>
  );
}

function ChapterBlock({
  title,
  hint,
  href,
  current,
  count,
  expanded,
  onToggle,
  muted,
  children,
}: {
  title: string;
  hint: string | undefined;
  /** 点标题打开章画布；未分章没有 */
  href?: string;
  current?: boolean;
  count: string;
  expanded: boolean;
  onToggle(): void;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="mb-1">
      <div
        className={cn(
          'flex w-full items-center rounded-md text-sm font-semibold hover:bg-sidebar-accent',
          muted && 'font-normal text-muted-foreground',
          current && 'bg-sidebar-accent text-sidebar-accent-foreground',
        )}
      >
        <button
          type="button"
          className="shrink-0 self-stretch rounded-s-md px-1 opacity-60 hover:opacity-100"
          title={expanded ? '折叠' : '展开'}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} />
        </button>
        {(() => {
          const body = (
            <>
              {muted ? (
                <FolderOpen className="size-3.5 shrink-0 opacity-60" />
              ) : (
                <BookOpen className="size-3.5 shrink-0 opacity-60" />
              )}
              <span className="truncate">{title}</span>
              <span className="ms-auto shrink-0 text-[10px] font-normal text-muted-foreground">{count}</span>
            </>
          );
          const cls = 'flex min-w-0 flex-1 items-center gap-1 py-1.5 pe-1 text-start no-underline';
          return href ? (
            <a href={href} className={cls} title={hint}>
              {body}
            </a>
          ) : (
            <button type="button" className={cls} title={hint} onClick={onToggle}>
              {body}
            </button>
          );
        })()}
      </div>
      {expanded && <div className="ms-2.5 border-s border-sidebar-border ps-1">{children}</div>}
    </div>
  );
}

function FlowRow({
  flowRef: f,
  place,
  current,
  expanded,
  onToggle,
  selection,
  onPick,
}: {
  flowRef: FlowRef;
  /** 第几节；不属于任何章时不写 */
  place: string | undefined;
  current: boolean;
  expanded: boolean;
  onToggle(): void;
  selection: readonly string[];
  onPick(nodeId: string): void;
}) {
  const { dir, values } = useProject();
  const entry = manifestOf(values).entry;
  return (
    <div>
      <div
        className={cn(
          'flex items-center rounded-md transition-colors',
          current
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        )}
      >
        <button
          type="button"
          className="shrink-0 self-stretch rounded-s-md px-1 opacity-60 hover:opacity-100"
          title={expanded ? '折叠节点' : '展开节点'}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} />
        </button>
        <a
          href={flowHref(dir, f.id)}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2 py-1.5 pe-2.5 text-sm no-underline',
            current && 'font-medium',
          )}
        >
          <Workflow className="size-3.5 shrink-0 self-start opacity-60" style={{ marginTop: 3 }} />
          <span className="flex min-w-0 flex-col">
            <span
              className={cn('truncate', !hasTitle(f.flow) && 'italic opacity-75')}
              title={hasTitle(f.flow) ? undefined : '还没有标题，暂时显示开头一句；在右边的属性面板里补'}
            >
              {place && <span className="me-1 text-muted-foreground not-italic">{place}</span>}
              {flowLabel(f.flow, f.id)}
            </span>
            <span className="truncate font-mono text-[10px] opacity-50" title="标识：程序和存档用的字符串">
              {f.id}
            </span>
          </span>
          {f.id === entry && (
            <Badge variant="secondary" className="ms-auto">
              开局
            </Badge>
          )}
        </a>
      </div>
      {expanded && <NodeRows flowId={f.id} flow={f.flow} current={current} selection={selection} onPick={onPick} />}
    </div>
  );
}

function NodeRows({
  flowId,
  flow,
  current,
  selection,
  onPick,
}: {
  flowId: string;
  flow: Raw;
  current: boolean;
  selection: readonly string[];
  onPick(nodeId: string): void;
}) {
  const project = useProject();
  const { dir, portsOf, nodeEditors } = project;
  const rows = useMemo(() => {
    const ctx = project.context(flowId);
    const nodes = nodesOf(flow);
    return nodeOrder(flow, portsOf).map((id) => {
      const node = nodes[id] ?? {};
      const editor = nodeEditors.get(asText(node.type));
      let line = '';
      try {
        line = editor?.summary?.(node, ctx)[0] ?? '';
      } catch {
        line = '';
      }
      return {
        id,
        group: editor?.group ?? 'unknown',
        type: editor?.label ?? '未知',
        text: asText(node.title) || line || id,
      };
    });
  }, [project, flowId, flow, portsOf, nodeEditors]);

  if (!rows.length) return <p className="py-1 ps-7 text-xs text-muted-foreground">还没有节点</p>;
  const picked = new Set(current ? selection : []);
  return (
    <ul className="tree-nodes mt-0.5 mb-1 ms-3 flex flex-col border-s border-sidebar-border ps-1.5">
      {rows.map((r) => {
        const cls = cn(
          `tree-node group-${r.group} flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-start text-xs no-underline`,
          picked.has(r.id)
            ? 'bg-primary/15 font-medium text-foreground'
            : 'text-sidebar-foreground/80 hover:bg-sidebar-accent',
        );
        const body = (
          <>
            <span className="tree-node-dot" />
            <span className="shrink-0 text-[10px] text-muted-foreground">{r.type}</span>
            <span className="truncate">{r.text}</span>
            {flow.start === r.id && <span className="ms-auto shrink-0 text-[10px] text-muted-foreground">开头</span>}
          </>
        );
        return (
          <li key={r.id} title={`节点名：${r.id}`}>
            {current ? (
              <button type="button" className={cls} onClick={() => onPick(r.id)}>
                {body}
              </button>
            ) : (
              <a href={flowHref(dir, flowId, r.id)} className={cls}>
                {body}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
