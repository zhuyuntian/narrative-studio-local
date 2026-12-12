/**
 * 章节地图的侧边预览：点地图上的方块打开。看这张剧情图的画面、开头几句、从哪来到哪去，
 * 可以直接改标题；"预览"打开浮动试玩窗口，"打开画布"进入编辑。
 */
import { useMemo, type ReactNode } from 'react';
import { ExternalLink, MonitorPlay, X } from 'lucide-react';
import { asText } from '@studio/kernel';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { namesOf } from '../model/names.ts';
import { issueTarget } from '../model/issues.ts';
import type { MapEdge } from '../model/overview.ts';
import { characterRefs, characters, findFlow, flowLabel, flowTexts, manifestOf, type Raw } from '../model/project.ts';
import { EmptyThumb } from './NodeCard.tsx';
import { setIn } from '../model/paths.ts';
import { screenOf } from '../model/screen.ts';
import { unitWords } from '../model/chapters.ts';
import { flowVisuals, VISUAL_LABELS } from '../model/visuals.ts';
import { flowHref } from '../route.ts';
import { Field } from '../ui/parts.tsx';
import { editFlow, useProject } from './context.ts';
import { IssueList } from './IssueList.tsx';
import type { MediaLookup } from './media.ts';

const MAX_THUMBS = 6;
const MAX_LINES = 6;
const THUMB_H = 84;

export function FlowPreview({
  flowId,
  edges,
  media,
  onSelect,
  onPreview,
  onClose,
  children,
}: {
  flowId: string;
  edges: readonly MapEdge[];
  media: MediaLookup;
  onSelect(id: string): void;
  onPreview(): void;
  onClose(): void;
  /** 标识下面多放的内容，如章画布里的小节顺序与所属章 */
  children?: ReactNode;
}) {
  const { dir, values, store, issues } = useProject();
  const flow: Raw = findFlow(values, flowId)?.flow ?? {};
  const people = useMemo(() => new Map(characterRefs(values).map((c) => [c.id, c.value])), [values]);
  const names = useMemo(() => new Map(characters(values).map((c) => [c.id, c.name])), [values]);
  const visuals = flowVisuals(flow, people).slice(0, MAX_THUMBS);
  const lines = flowTexts(flow, MAX_LINES);
  const screen = screenOf(values);
  const label = (id: string) => flowLabel(findFlow(values, id)?.flow ?? {}, id);
  const out = edges.filter((e) => e.from === flowId);
  const into = edges.filter((e) => e.to === flowId);
  const found = issues.filter((i) => issueTarget(i).flowId === flowId);
  const unit = unitWords(values);
  const setTitle = (v: string) =>
    editFlow(
      store,
      flowId,
      `修改${unit.name}标题`,
      (f) => (v ? { ...f, title: v } : (setIn(f, ['title'], undefined) as Raw)),
      `${flowId}/title`,
    );

  return (
    <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-l bg-background px-4 py-3">
      <div className="sticky top-0 z-20 -mx-4 -mt-3 mb-3 flex shrink-0 items-center gap-2 border-b bg-background px-4 py-3">
        <h3 className="text-xs font-semibold text-muted-foreground">{unit.name}预览</h3>
        <span className="flex-1" />
        <button type="button" className="rounded p-1 hover:bg-muted" title="关闭预览" onClick={onClose}>
          <X className="size-3.5" />
        </button>
      </div>
      <Field label="标题">
        <Input
          value={asText(flow.title)}
          placeholder="还没有标题：起一个中文名"
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-mono text-muted-foreground" title="标识：程序和存档用的字符串">
          {flowId}
        </span>
        {asText(flow.kind) && <Badge variant="outline">{namesOf(values).kind(asText(flow.kind))}</Badge>}
        {flow.status === 'draft' && <Badge variant="secondary">草稿</Badge>}
        {manifestOf(values).entry === flowId && <Badge variant="secondary">开局</Badge>}
      </div>
      {children}
      <div className="mb-3 flex gap-2">
        <Button size="sm" onClick={onPreview} title={`打开浮动试玩窗口，从${unit.self}开头播`}>
          <MonitorPlay />
          预览
        </Button>
        <a href={flowHref(dir, flowId)}>
          <Button size="sm" variant="outline">
            <ExternalLink />
            打开画布
          </Button>
        </a>
      </div>

      <IssueList dir={dir} issues={found.slice(0, 4)} />

      <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">画面</h4>
      {visuals.length ? (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {visuals.map((v) => {
            const m = media(v.asset);
            const url = m.url;
            const width = v.kind === 'portrait' ? THUMB_H * 0.6 : (THUMB_H * screen.width) / screen.height;
            return (
              <div
                key={v.asset}
                className="node-thumb"
                style={{ width, height: THUMB_H }}
                title={`${VISUAL_LABELS[v.kind]} ${m.name}（${v.asset}）${m.note ? ` · ${m.note}` : ''}`}
              >
                {!url ? (
                  <EmptyThumb kind={v.kind} note={m.note} placeholder={m.placeholder} />
                ) : v.kind === 'video' ? (
                  <video src={`${url}#t=0.5`} preload="metadata" muted playsInline />
                ) : (
                  <img src={url} alt={m.name} loading="lazy" />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mb-3 text-xs text-muted-foreground">没有用到背景、图片、视频或立绘。</p>
      )}

      <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">开头几句</h4>
      {lines.length ? (
        <div className="mb-3 flex flex-col gap-1 text-sm leading-relaxed">
          {lines.map((l, i) => (
            <p key={i} className={l.speaker ? '' : 'text-muted-foreground'}>
              {l.speaker && <span className="font-medium">{names.get(l.speaker) ?? l.speaker}：</span>}
              {l.text}
            </p>
          ))}
        </div>
      ) : (
        <p className="mb-3 text-xs text-muted-foreground">还没有台词或旁白。</p>
      )}

      <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">从这里去</h4>
      <EdgeList edges={out} side="to" label={label} onSelect={onSelect} empty={`没有跳转或调用到别的${unit.name}。`} />
      <h4 className="mt-3 mb-1.5 text-xs font-semibold text-muted-foreground">从哪里来</h4>
      <EdgeList
        edges={into}
        side="from"
        label={label}
        onSelect={onSelect}
        empty={`没有别的${unit.name}跳转或调用到这里。`}
      />
    </aside>
  );
}

function EdgeList({
  edges,
  side,
  label,
  onSelect,
  empty,
}: {
  edges: readonly MapEdge[];
  side: 'from' | 'to';
  label(id: string): string;
  onSelect(id: string): void;
  empty: string;
}) {
  if (!edges.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col gap-0.5 text-sm">
      {edges.map((e, i) => {
        const id = e[side];
        return (
          <li key={i} className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">{e.label}</span>
            {e.missing && side === 'to' ? (
              <span className="text-destructive">{id}（不存在）</span>
            ) : (
              <button type="button" className="truncate text-primary hover:underline" onClick={() => onSelect(id)}>
                {label(id)}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
