/**
 * 场景内容，按剧本方式编辑：一行一步。
 * 在文字里输入"角色名：台词"会自动拆出说话人；说话人空着就是旁白。
 * 回车在下面新起一行；空行上按退格删掉这一行。
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import { asList, asRecord, asText, characterName } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { Textarea } from '@studio/ui/components/textarea';
import { mediaFileUrl } from '../../api.ts';
import { mediaKind } from '../../model/assets.ts';
import { insertAt, move, setIn } from '../../model/paths.ts';
import { characterRefs } from '../../model/project.ts';
import {
  INSERT_KINDS,
  isTextStep,
  portraitChoices,
  speakerId,
  splitSpeaker,
  STEP_ASSET_TYPES,
  textOf,
  withText,
} from '../../model/script.ts';
import { Choice } from '../../ui/parts.tsx';
import { useProject } from '../context.ts';
import { ActionIcon, ActionLabel } from '../ScriptAction.tsx';
import { EffectRow } from './EffectsEditor.tsx';
import { AssetInput } from './AssetInput.tsx';

interface Props {
  value: unknown[];
  flowId: string;
  onChange(steps: unknown[]): void;
}

export function ScriptEditor({ value, flowId, onChange }: Props) {
  const project = useProject();
  const speakersId = useId();
  const ctx = project.context(flowId);
  const people = ctx.characters;
  const texts = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [focus, setFocus] = useState<{ index: number; at: 'start' | 'end' } | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const dragging = useRef<{
    from: number;
    steps: unknown[];
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const dropAt = useRef<number | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const characterDocs = new Map(characterRefs(project.values).map((c) => [c.id, c.value]));
  const assetFiles = new Map(
    asList(project.values['assets.yaml']).map((a) => [asText(asRecord(a).id), asText(asRecord(a).file)]),
  );

  useEffect(() => {
    if (!focus) return;
    const el = texts.current[focus.index];
    if (el) {
      el.focus();
      const pos = focus.at === 'end' ? el.value.length : 0;
      el.setSelectionRange(pos, pos);
    }
    setFocus(null);
  }, [focus, value]);

  const put = (i: number, step: unknown) => onChange(setIn(value, [i], step) as unknown[]);
  const insertAfter = (i: number, step: unknown) => {
    onChange(insertAt(value, i + 1, step));
    if (isTextStep(step)) setFocus({ index: i + 1, at: 'start' });
  };
  const removeAt = (i: number) => onChange(value.filter((_, j) => j !== i));

  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= value.length) return;
    onChange(move(value, from, to));
    setCurrent((index) => {
      if (index === null) return null;
      if (index === from) return to;
      if (from < to && index > from && index <= to) return index - 1;
      if (to < from && index >= to && index < from) return index + 1;
      return index;
    });
  };

  const clearDrag = () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    dragging.current = null;
    dropAt.current = null;
    setDragIndex(null);
    setDropIndex(null);
  };

  useEffect(
    () => () => {
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );

  const trackDrop = () => {
    const source = dragging.current;
    const el = list.current;
    if (!source?.active || !el) return;
    const bounds = el.getBoundingClientRect();
    let slot: number | null = null;
    if (source.x >= bounds.left - 24 && source.x <= bounds.right + 24) {
      const rows = [...el.children];
      const before = rows.findIndex((row) => {
        const rect = row.getBoundingClientRect();
        return source.y < rect.top + rect.height / 2;
      });
      slot = before < 0 ? rows.length : before;
    }
    if (dropAt.current !== slot) {
      dropAt.current = slot;
      setDropIndex(slot);
    }
  };

  const startDrag = (event: PointerEvent<HTMLButtonElement>, from: number) => {
    if (event.button !== 0 || value.length < 2) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = {
      from,
      steps: value,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      active: false,
    };
    let parent: HTMLElement | null = list.current;
    while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
    const pane = parent;
    const tick = () => {
      const source = dragging.current;
      if (!source) return;
      if (source.active && pane && dropAt.current !== null) {
        const bounds = pane.getBoundingClientRect();
        const speed =
          source.y < bounds.top + 40
            ? -Math.min(16, (bounds.top + 40 - source.y) / 3)
            : source.y > bounds.bottom - 40
              ? Math.min(16, (source.y - bounds.bottom + 40) / 3)
              : 0;
        if (speed) {
          pane.scrollTop += speed;
          trackDrop();
        }
      }
      scrollFrame.current = requestAnimationFrame(tick);
    };
    scrollFrame.current = requestAnimationFrame(tick);
  };

  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const source = dragging.current;
    if (!source) return;
    source.x = event.clientX;
    source.y = event.clientY;
    if (!source.active && Math.hypot(source.x - source.startX, source.y - source.startY) >= 4) {
      source.active = true;
      setDragIndex(source.from);
    }
    trackDrop();
  };

  const drop = () => {
    const source = dragging.current;
    if (!source) return;
    const slot = dropAt.current;
    // 拖动期间内容若在别处被更新，不用旧顺序覆盖新内容。
    if (source.active && slot !== null && source.steps === value) {
      reorder(source.from, slot > source.from ? slot - 1 : slot);
    }
    clearDrag();
  };

  const onText = (i: number, who: string, text: string) => {
    const split = splitSpeaker(text, people);
    put(i, split ? withText(value[i], split.who, split.text) : withText(value[i], who, text));
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, i: number, who: string, text: string) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      insertAfter(i, { narration: '' });
    } else if (e.key === 'Backspace' && text === '' && !who && value.length > 1) {
      e.preventDefault();
      removeAt(i);
      const prev = value.slice(0, i).map(isTextStep).lastIndexOf(true);
      if (prev >= 0) setFocus({ index: prev, at: 'end' });
    } else if (e.key === 'ArrowUp' && e.currentTarget.selectionStart === 0) {
      const prev = value.slice(0, i).map(isTextStep).lastIndexOf(true);
      if (prev >= 0) {
        e.preventDefault();
        setFocus({ index: prev, at: 'end' });
      }
    } else if (e.key === 'ArrowDown' && e.currentTarget.selectionEnd === text.length) {
      const next = value.findIndex((s, j) => j > i && isTextStep(s));
      if (next >= 0) {
        e.preventDefault();
        setFocus({ index: next, at: 'start' });
      }
    }
  };

  const tools = (i: number) => (
    <span className="step-tools">
      <Button
        variant="ghost"
        size="icon-xs"
        tabIndex={-1}
        disabled={i === 0}
        onClick={() => reorder(i, i - 1)}
        title="上移"
      >
        <ArrowUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        tabIndex={-1}
        disabled={i === value.length - 1}
        onClick={() => reorder(i, i + 1)}
        title="下移"
      >
        <ArrowDown />
      </Button>
      <Button variant="ghost" size="icon-xs" tabIndex={-1} onClick={() => removeAt(i)} title="删除这一行">
        <X />
      </Button>
    </span>
  );

  /** 对白下面一行：服装、表情（选中这一行时可改，平时只显示设过的） */
  const portraitRow = (step: unknown, i: number, who: string, line: Record<string, unknown>) => {
    const choices = portraitChoices(characterDocs.get(who), line);
    const portraits = asRecord(asRecord(characterDocs.get(who)).portraits);
    const outfitName = (id: string) => asText(asRecord(portraits.outfitNames)[id]) || id;
    const faceName = (id: string) => asText(asRecord(portraits.faceNames)[id]) || id;
    const face = asText(line.face);
    const outfit = asText(line.outfit);
    if (current !== i) {
      if (!face && !outfit) return null;
      return (
        <div className="portrait-row summary" onClick={() => setFocus({ index: i, at: 'end' })}>
          {[outfit && `服装 ${outfitName(outfit)}`, face && `表情 ${faceName(face)}`].filter(Boolean).join(' · ')}
        </div>
      );
    }
    if (!choices) {
      if (!face && !outfit) return null;
      return (
        <div className="portrait-row summary" title="这个角色还没有立绘表，在角色页里加">
          {[outfit && `服装 ${outfitName(outfit)}`, face && `表情 ${faceName(face)}`].filter(Boolean).join(' · ')}
          （没有立绘表）
        </div>
      );
    }
    const file = assetFiles.get(choices.asset) ?? '';
    const setPart = (key: 'face' | 'outfit', v: string) => put(i, setIn(step, ['line', key], v || undefined));
    return (
      <div className="portrait-row">
        {file && mediaKind(file) === 'image' ? (
          <img
            className="portrait-thumb"
            src={mediaFileUrl(project.dir, file)}
            alt=""
            title={choices.asset}
            onError={(e) => {
              // 素材登记了但文件还没有：显示成空的占位
              e.currentTarget.removeAttribute('src');
              e.currentTarget.classList.add('empty');
            }}
          />
        ) : (
          <span className="portrait-thumb empty" title={choices.asset || '没有立绘'} />
        )}
        <label title="服装">
          <span>服装</span>
          <Choice
            size="sm"
            value={outfit}
            options={choices.outfits.map((o) => ({ value: o, label: outfitName(o) }))}
            empty={`默认（${outfitName(choices.defaultOutfit)}）`}
            onChange={(v) => setPart('outfit', v)}
          />
        </label>
        <label title="表情">
          <span>表情</span>
          <Choice
            size="sm"
            value={face}
            options={choices.faces.map((f) => ({ value: f, label: faceName(f) }))}
            empty={`默认（${faceName('neutral')}）`}
            onChange={(v) => setPart('face', v)}
          />
        </label>
      </div>
    );
  };

  const row = (step: unknown, i: number) => {
    if (isTextStep(step)) {
      const { who, text } = textOf(step);
      const line = asRecord(asRecord(step).line);
      return (
        <div className={`script-row${current === i ? ' current' : ''}`} key={i}>
          <Input
            className="speaker"
            list={speakersId}
            value={who ? characterName(ctx, who) : ''}
            placeholder="旁白"
            onChange={(e) => put(i, withText(step, speakerId(e.target.value, people), text))}
            onFocus={() => setCurrent(i)}
          />
          <Textarea
            ref={(el) => {
              texts.current[i] = el;
            }}
            className="line-text"
            rows={1}
            value={text}
            placeholder={i === 0 && value.length === 1 ? '输入台词或旁白；"林晚：你好"会自动识别说话人' : ''}
            onChange={(e) => onText(i, who, e.target.value)}
            onKeyDown={(e) => onKey(e, i, who, text)}
            onFocus={() => setCurrent(i)}
          />
          {who && (
            <AssetInput
              compact
              className="voice"
              value={asText(line.voice)}
              types={['voice']}
              placeholder="配音"
              onChange={(v) => put(i, setIn(step, ['line', 'voice'], v || undefined))}
            />
          )}
          {tools(i)}
          {who && portraitRow(step, i, who, line)}
        </div>
      );
    }
    const s = asRecord(step);
    const kind = Object.keys(s)[0] ?? '';
    const raw = s[kind];
    let control;
    if (kind === 'wait') {
      control = (
        <Input
          type="number"
          min={0}
          step={0.5}
          value={typeof raw === 'number' ? raw : 0}
          onChange={(e) => put(i, { wait: Number(e.target.value) })}
        />
      );
    } else if (kind === 'effect') {
      control = <EffectRow value={raw} flowId={flowId} onChange={(v) => put(i, { effect: v })} />;
    } else if (kind === 'bgm' && raw === 'stop') {
      control = <span className="text-sm text-muted-foreground">停止音乐</span>;
    } else if (kind === 'video') {
      const video = typeof raw === 'string' ? { id: raw } : asRecord(raw);
      const setVideo = (next: Record<string, unknown>) => {
        const keys = Object.keys(next).filter((k) => next[k] !== undefined);
        put(i, { video: keys.length === 1 && keys[0] === 'id' ? next.id : next });
      };
      control = (
        <span className="flex items-center gap-2">
          <AssetInput
            className="flex-1"
            value={asText(video.id)}
            types={['video']}
            onChange={(v) => setVideo({ ...video, id: v })}
            placeholder="视频素材 id"
          />
          <label className="flex shrink-0 items-center gap-1.5 text-xs">
            <Checkbox
              checked={video.skippable === true}
              onCheckedChange={(checked) => setVideo({ ...video, skippable: checked || undefined })}
            />
            可跳过
          </label>
        </span>
      );
    } else if (STEP_ASSET_TYPES[kind]) {
      const types = STEP_ASSET_TYPES[kind] ?? [];
      control = <AssetInput value={asText(raw)} types={types} onChange={(v) => put(i, { [kind]: v })} />;
    } else {
      control = <code className="font-mono text-xs">{JSON.stringify(step)}</code>;
    }
    return (
      <div className={`script-row media${current === i ? ' current' : ''}`} key={i} onFocus={() => setCurrent(i)}>
        <span className="step-kind">
          <ActionLabel kind={kind} />
        </span>
        <div className="step-control">{control}</div>
        {tools(i)}
      </div>
    );
  };

  const at = current !== null && current < value.length ? current : value.length - 1;
  return (
    <div className="script">
      <p className="mb-2 px-1 text-xs text-muted-foreground">拖动每行左侧的手柄调整顺序</p>
      <div role="list" aria-label="剧情内容" ref={list}>
        {value.map((step, i) => (
          <div
            key={i}
            role="listitem"
            aria-label={`第 ${i + 1} 行`}
            className={`script-item${dragIndex === i ? ' dragging' : ''}${dropIndex === i ? ' drop-before' : ''}${i === value.length - 1 && dropIndex === value.length ? ' drop-after' : ''}`}
          >
            <button
              type="button"
              className="step-drag-handle"
              disabled={value.length < 2}
              aria-label={`拖动第 ${i + 1} 行调整顺序`}
              title="拖动调整顺序；也可按 Alt + ↑ / ↓"
              onPointerDown={(event) => startDrag(event, i)}
              onPointerMove={moveDrag}
              onPointerUp={drop}
              onPointerCancel={clearDrag}
              onLostPointerCapture={clearDrag}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  clearDrag();
                  return;
                }
                if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
                event.preventDefault();
                const to = i + (event.key === 'ArrowUp' ? -1 : 1);
                reorder(i, to);
                if (to >= 0 && to < value.length) {
                  const items = event.currentTarget
                    .closest('[role="list"]')
                    ?.querySelectorAll<HTMLButtonElement>('.step-drag-handle');
                  items?.[to]?.focus();
                }
              }}
            >
              <GripVertical aria-hidden="true" size={14} />
            </button>
            {row(step, i)}
          </div>
        ))}
      </div>
      {value.length === 0 && <p className="p-1 text-xs text-muted-foreground">还没有内容。</p>}
      <div className="script-insert">
        <p className="mb-2 text-xs text-muted-foreground">插入动作{at >= 0 ? ` · 第 ${at + 1} 行后` : ''}</p>
        <div role="group" aria-label="插入剧情动作" className="grid grid-cols-3 gap-2">
          {INSERT_KINDS.map((k) => (
            <Button
              type="button"
              variant="secondary"
              size="default"
              className="justify-start border-border px-2 text-xs shadow-sm"
              key={k.key}
              onClick={() => insertAfter(at, k.create())}
            >
              <ActionIcon kind={k.key} />
              {k.label}
            </Button>
          ))}
        </div>
      </div>
      <datalist id={speakersId}>
        {people.map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
    </div>
  );
}
