/**
 * 结构类控件：一组文字、对象、键值表、任意项列表、几种写法选一种、开关。
 * 模块配置、角色和剧情图上的模块数据大多由它们拼成。
 */
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import {
  asList,
  asRecord,
  asText,
  type Control,
  type EditorContext,
  type FieldDecl,
  type Variant,
} from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import { insertAt, move, setIn } from '../../model/paths.ts';
import { Choice } from '../../ui/parts.tsx';
import { ControlInput, FieldEditor } from './FieldEditor.tsx';

type Of<K extends Control['kind']> = Extract<Control, { kind: K }>;

/** 一组短文字：回车或逗号添加，点 × 删除 */
export function TagsInput({
  value,
  suggestions,
  labels = {},
  placeholder,
  onChange,
}: {
  value: unknown[];
  suggestions: string[];
  labels?: Record<string, string>;
  placeholder?: string;
  onChange(v: string[]): void;
}) {
  const listId = useId();
  const [draft, setDraft] = useState('');
  const tags = value.map(asText);
  const add = (text: string) => {
    const parts = text
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter((t) => t && !tags.includes(t));
    if (parts.length) onChange([...tags, ...parts]);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && tags.length) {
      onChange(tags.slice(0, -1));
    }
  };
  const left = suggestions.filter((s) => !tags.includes(s));
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input px-1.5 py-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
      {tags.map((t, i) => (
        <span
          key={`${t}-${i}`}
          className="inline-flex h-6 items-center gap-0.5 rounded-md bg-secondary ps-2 pe-0.5 font-mono text-xs"
        >
          <span title={t}>{labels[t] || t}</span>
          <button
            type="button"
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            onClick={() => onChange(tags.filter((_, j) => j !== i))}
            aria-label={`删除 ${t}`}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        className="h-6 min-w-20 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
        value={draft}
        list={left.length ? listId : undefined}
        placeholder={tags.length ? '' : (placeholder ?? '输入后按回车')}
        onChange={(e) => {
          const v = e.target.value;
          // 从候选列表里选中时直接加入
          if (left.includes(v)) add(v);
          else setDraft(v);
        }}
        onKeyDown={onKey}
        onBlur={() => draft && add(draft)}
      />
      {left.length > 0 && (
        <datalist id={listId}>
          {left.map((s) => (
            <option key={s} value={s} label={labels[s]} />
          ))}
        </datalist>
      )}
    </div>
  );
}

/** 对象：逐个字段编辑。boxed 时画一个框（嵌套在别的字段里时） */
export function ObjectEditor({
  fields,
  value,
  flowId,
  onChange,
  boxed = true,
}: {
  fields: FieldDecl[];
  value: unknown;
  flowId: string;
  onChange(v: unknown): void;
  boxed?: boolean;
}) {
  const record = asRecord(value);
  const body = fields.map((f) => (
    <FieldEditor
      key={f.key}
      field={f}
      value={record[f.key]}
      flowId={flowId}
      onChange={(v) => onChange(setIn(record, [f.key], v))}
    />
  ));
  return boxed ? <div className="rounded-lg border p-3 pb-0">{body}</div> : <>{body}</>;
}

/** 可选的对象或列表：没有时显示"添加"，有时显示内容和"移除" */
export function OptionalBlock({
  present,
  label,
  onAdd,
  onRemove,
  children,
}: {
  present: boolean;
  label: string;
  onAdd(): void;
  onRemove(): void;
  children: ReactNode;
}) {
  if (!present)
    return (
      <Button variant="outline" size="sm" className="self-start" onClick={onAdd}>
        <Plus />
        {label ? `设置${label}` : '填写'}
      </Button>
    );
  return (
    <div className="flex flex-col gap-1">
      {children}
      <Button variant="ghost" size="xs" className="self-start text-muted-foreground" onClick={onRemove}>
        <X />
        {label ? `不设${label}` : '清空'}
      </Button>
    </div>
  );
}

/** 键名：失去焦点或回车时才改 */
function KeyInput({ name, taken, onRename }: { name: string; taken: string[]; onRename(to: string): void }) {
  const [draft, setDraft] = useState(name);
  const bad = draft !== name && (!draft.trim() || taken.includes(draft.trim()));
  const commit = () => {
    const to = draft.trim();
    if (to === name || bad) setDraft(name);
    else onRename(to);
  };
  return (
    <Input
      className="font-mono text-xs md:text-xs"
      value={draft}
      aria-invalid={bad}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

const renameKey = (record: Record<string, unknown>, from: string, to: string) =>
  Object.fromEntries(Object.entries(record).map(([k, v]) => [k === from ? to : k, v]));

/** 键 → 值的表 */
export function RecordEditor({
  control,
  value,
  flowId,
  ctx,
  onChange,
}: {
  control: Of<'record'>;
  value: unknown;
  flowId: string;
  ctx: EditorContext;
  onChange(v: Record<string, unknown>): void;
}) {
  const record = asRecord(value);
  const fixed = control.fixedKeys?.(ctx);
  const [draft, setDraft] = useState('');
  const listId = useId();
  const keys = fixed ? [...fixed, ...Object.keys(record).filter((k) => !fixed.includes(k))] : Object.keys(record);
  const structured = control.value.kind === 'object';
  const labels = control.labels?.(ctx) ?? {};
  const suggestions = (control.keys?.(ctx) ?? []).filter((k) => !(k in record));
  const add = () => {
    const key = draft.trim();
    if (!key || key in record) return;
    onChange({ ...record, [key]: control.create(ctx, key) });
    setDraft('');
  };

  if (fixed && !fixed.length && !keys.length)
    return <p className="text-xs text-muted-foreground">（还没有可填的{control.keyLabel}）</p>;

  return (
    <div className="flex flex-col gap-1.5">
      {keys.map((key) => {
        const stray = fixed !== undefined && !fixed.includes(key);
        const head = fixed ? (
          <span
            className={cn('truncate font-mono text-xs', stray && 'text-destructive')}
            title={stray ? `没有这个${control.keyLabel}` : key}
          >
            {labels[key] || key}
          </span>
        ) : (
          <div className="min-w-0">
            <KeyInput name={key} taken={Object.keys(record)} onRename={(to) => onChange(renameKey(record, key, to))} />
            {labels[key] && labels[key] !== key && <span className="text-xs text-muted-foreground">{labels[key]}</span>}
          </div>
        );
        const remove = (!fixed || stray) && (
          <Button
            variant="ghost"
            size="icon-xs"
            title="删除"
            onClick={() => onChange(setIn(record, [key], undefined) as Record<string, unknown>)}
          >
            <X />
          </Button>
        );
        const input = (
          <ControlInput
            control={control.value}
            value={record[key]}
            flowId={flowId}
            {...(fixed ? { optional: true } : {})}
            onChange={(v) => onChange(setIn(record, [key], v) as Record<string, unknown>)}
          />
        );
        return structured ? (
          <div key={key} className="rounded-lg border p-3 pb-0">
            <div className="mb-2 flex items-center gap-2">
              <div className="w-40">{head}</div>
              <span className="flex-1" />
              {remove}
            </div>
            {input}
          </div>
        ) : (
          <div key={key} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto] items-center gap-1.5">
            {head}
            {input}
            {remove || <span className="w-6" />}
          </div>
        );
      })}
      {!fixed && (
        <div className="flex gap-1.5">
          <Input
            className="font-mono text-xs md:text-xs"
            value={draft}
            list={suggestions.length ? listId : undefined}
            placeholder={`新${control.keyLabel}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
            }}
          />
          <Button variant="outline" size="sm" disabled={!draft.trim() || draft.trim() in record} onClick={add}>
            <Plus />
            添加
          </Button>
          {suggestions.length > 0 && (
            <datalist id={listId}>
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </div>
      )}
    </div>
  );
}

/** 列表，每项用同一个控件编辑 */
export function ItemsEditor({
  control,
  value,
  flowId,
  ctx,
  onChange,
}: {
  control: Of<'items'>;
  value: unknown;
  flowId: string;
  ctx: EditorContext;
  onChange(v: unknown[]): void;
}) {
  const list = asList(value);
  const min = control.min ?? 0;
  return (
    <div className="flex flex-col gap-2">
      {list.map((item, i) => (
        <div key={i} className="rounded-lg border p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium">
              {control.itemLabel} {i + 1}
            </span>
            <span className="flex gap-0.5">
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={i === 0}
                onClick={() => onChange(move(list, i, i - 1))}
                title="上移"
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={i === list.length - 1}
                onClick={() => onChange(move(list, i, i + 1))}
                title="下移"
              >
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={list.length <= min}
                onClick={() => onChange(list.filter((_, j) => j !== i))}
                title="删除"
              >
                <X />
              </Button>
            </span>
          </div>
          <ControlInput
            control={control.control}
            value={item}
            flowId={flowId}
            onChange={(v) => onChange(setIn(list, [i], v) as unknown[])}
          />
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange(insertAt(list, list.length, control.create(ctx, list.length)))}
      >
        <Plus />
        添加{control.itemLabel}
      </Button>
    </div>
  );
}

/** 几种写法选一种：先选写法，再编辑这种写法下的内容 */
export function VariantEditor({
  variants,
  value,
  flowId,
  ctx,
  optional,
  emptyLabel,
  onChange,
}: {
  emptyLabel?: string | undefined;
  variants: Variant[];
  value: unknown;
  flowId: string;
  ctx: EditorContext;
  optional?: boolean;
  onChange(v: unknown): void;
}) {
  const current = value === undefined ? undefined : variants.find((v) => v.match(value));
  return (
    <div className="flex flex-col gap-2">
      <Choice
        value={current?.key ?? ''}
        options={variants.map((v) => ({ value: v.key, label: v.label }))}
        {...(optional || !current ? { empty: optional ? (emptyLabel ?? '（默认）') : '（请选择）' } : {})}
        onChange={(key) => {
          const next = variants.find((v) => v.key === key);
          onChange(next ? next.create(ctx) : undefined);
        }}
      />
      {current?.control && <ControlInput control={current.control} value={value} flowId={flowId} onChange={onChange} />}
    </div>
  );
}

export function BooleanInput({
  value,
  label,
  onChange,
}: {
  value: unknown;
  label?: string;
  onChange(v: boolean): void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={value === true} onCheckedChange={(checked) => onChange(checked)} />
      {label ?? '是'}
    </label>
  );
}
