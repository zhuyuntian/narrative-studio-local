/** 画布上的节点卡片：类型、标题、缩略图、摘要、出口 */
import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  asList,
  asRecord,
  asText,
  type EditorContext,
  type Issue,
  type NodeEditor,
  type PortDecl,
} from '@studio/kernel';
import { portKey } from '../model/flow-ops.ts';
import type { Raw } from '../model/project.ts';
import { VISUAL_LABELS, type Visual } from '../model/visuals.ts';
import { isTextStep } from '../model/script.ts';
import { ACTION_LABELS, ActionLabel } from './ScriptAction.tsx';

export interface CardData extends Record<string, unknown> {
  nodeId: string;
  node: Raw;
  editor: NodeEditor | undefined;
  ctx: EditorContext;
  isStart: boolean;
  issues: Issue[];
  ports: PortDecl[];
  /** 这个节点用到的画面；url 为 null 时素材文件还没有，note 是说明（占位素材是描述） */
  thumbs: (Visual & { name?: string; url: string | null; note?: string; placeholder?: boolean })[];
  /** 工程画面的宽高比（宽 / 高），背景和视频缩略图照它 */
  ratio: number;
}

const THUMB_H = 72;

/** 没有文件的缩略图：占位素材写"占位背景"和描述，缺文件的只写类型 */
export function EmptyThumb({
  kind,
  note,
  placeholder,
}: {
  kind: Visual['kind'];
  note?: string;
  placeholder?: boolean;
}) {
  const desc = placeholder ? (note ?? '').replace(/^占位：?/, '') : '';
  return (
    <span className={`node-thumb-empty${placeholder ? ' placeholder' : ''}`}>
      <span>
        {kind === 'video' && '▶ '}
        {placeholder ? `占位${VISUAL_LABELS[kind]}` : VISUAL_LABELS[kind]}
      </span>
      {desc && <span className="node-thumb-desc">{desc}</span>}
    </span>
  );
}

function Thumb({ thumb, ratio }: { thumb: CardData['thumbs'][number]; ratio: number }) {
  const width = thumb.kind === 'portrait' ? THUMB_H * 0.6 : THUMB_H * ratio;
  const label = `${VISUAL_LABELS[thumb.kind]} ${thumb.name || thumb.asset}（${thumb.asset}）${thumb.note ? ` · ${thumb.note}` : ''}`;
  return (
    <div className="node-thumb" style={{ width, height: THUMB_H }} title={label}>
      {!thumb.url ? (
        <EmptyThumb
          kind={thumb.kind}
          {...(thumb.note ? { note: thumb.note } : {})}
          {...(thumb.placeholder ? { placeholder: true } : {})}
        />
      ) : thumb.kind === 'video' ? (
        <video src={`${thumb.url}#t=0.5`} preload="metadata" muted playsInline />
      ) : (
        <img src={thumb.url} alt={label} loading="lazy" />
      )}
      {thumb.kind === 'video' && thumb.url && <span className="node-thumb-badge">▶</span>}
    </div>
  );
}

export type CardNode = Node<CardData, 'card'>;

function SummaryLine({ line, step }: { line: string; step: unknown }) {
  const value = asRecord(step);
  const key = Object.keys(value)[0] ?? '';
  const kind = key === 'bgm' && value.bgm === 'stop' ? 'bgm_stop' : key;
  // 只标记实际动作，旁白中即使写了“［背景］”也照原文显示。
  if (isTextStep(step) || !ACTION_LABELS[kind])
    return <>{line || <span className="text-muted-foreground">（空）</span>}</>;
  const prefix = `［${ACTION_LABELS[kind]}］`;
  // 摘要末尾可能是“……共 N 步”，不能误当成后面被省略的动作。
  if (!(kind === 'wait' ? line.startsWith('［停顿 ') : line.startsWith(prefix))) return <>{line}</>;
  const content =
    kind === 'wait' ? `${asText(value.wait)} 秒` : line.startsWith(prefix) ? line.slice(prefix.length) : line;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ActionLabel kind={kind} compact />
      {content && (
        <span className="truncate" title={content}>
          {content}
        </span>
      )}
    </span>
  );
}

function CardView({ data, selected }: NodeProps<CardNode>) {
  const { nodeId, node, editor, ctx, isStart, issues, ports, thumbs, ratio } = data;
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.length - errors;
  const title = asText(node.title);
  let summary: string[] = [];
  try {
    summary = editor?.summary?.(node, ctx) ?? [];
  } catch {
    summary = [];
  }
  const multi = ports.length > 1;
  const steps = node.type === 'scene' || node.type === 'end' ? asList(node.steps) : [];
  const stepOffset = node.type === 'end' && node.ending ? 1 : 0;
  return (
    <div
      className={`node-card group-${editor?.group ?? 'unknown'}${selected ? ' selected' : ''}${errors ? ' has-error' : ''}`}
    >
      <Handle type="target" position={Position.Left} id="in" className="handle-in" />
      <div className="node-head">
        <span className="node-type">{editor?.label ?? `未知：${asText(node.type)}`}</span>
        <span className={`node-title${title ? '' : ' node-title-id'}`} title={nodeId}>
          {title || nodeId}
        </span>
        {isStart && <span className="node-chip node-start">开头</span>}
        {errors > 0 && (
          <span className="node-chip node-error" title={issues.map((i) => i.message).join('\n')}>
            {errors}
          </span>
        )}
        {errors === 0 && warnings > 0 && (
          <span className="node-chip node-warn" title={issues.map((i) => i.message).join('\n')}>
            {warnings}
          </span>
        )}
      </div>
      {thumbs.length > 0 && (
        <div className="node-thumbs">
          {thumbs.map((t) => (
            <Thumb key={t.asset} thumb={t} ratio={ratio} />
          ))}
        </div>
      )}
      {summary.length > 0 && (
        <div className="node-body">
          {summary.map((line, i) => (
            <div key={i} className="node-line">
              <SummaryLine line={line} step={i >= stepOffset ? steps[i - stepOffset] : undefined} />
            </div>
          ))}
        </div>
      )}
      {asText(node.note) && <div className="node-note">{asText(node.note)}</div>}
      {multi && (
        <div className="node-ports">
          {ports.map((p) => (
            <div key={portKey(p.path)} className="node-port">
              <span>{p.label}</span>
              <Handle type="source" position={Position.Right} id={portKey(p.path)} className="handle-out" />
            </div>
          ))}
        </div>
      )}
      {ports.length === 1 && ports[0] && (
        <Handle type="source" position={Position.Right} id={portKey(ports[0].path)} className="handle-out" />
      )}
    </div>
  );
}

export const NodeCard = memo(CardView);
