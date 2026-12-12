/** 按字段声明生成控件。控件把新值交给 onChange；可选字段清空时交出 undefined（删掉这个键） */
import { useId, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, ExternalLink, Plus, X } from 'lucide-react';
import { asList, asRecord, asText, flowName, type Control, type EditorContext, type FieldDecl } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { Textarea } from '@studio/ui/components/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@studio/ui/components/collapsible';
import { insertAt, move, setIn } from '../../model/paths.ts';
import { nodesOf, END } from '../../model/flow-ops.ts';
import { findFlow } from '../../model/project.ts';
import { Choice } from '../../ui/parts.tsx';
import { useProject } from '../context.ts';
import { AssetInput } from './AssetInput.tsx';
import { SentenceCondition } from './SentenceCondition.tsx';
import { EffectsEditor } from './EffectsEditor.tsx';
import { ScriptEditor } from './ScriptEditor.tsx';
import {
  BooleanInput,
  ItemsEditor,
  ObjectEditor,
  OptionalBlock,
  RecordEditor,
  TagsInput,
  VariantEditor,
} from './StructControls.tsx';

interface FieldProps {
  field: FieldDecl;
  value: unknown;
  flowId: string;
  onChange(value: unknown): void;
  primaryItemKeys?: readonly string[];
}

export function MoreSettings({ children, label = '更多设置' }: { children: ReactNode; label?: string }) {
  return (
    <Collapsible className="mb-3 rounded-lg border bg-muted/20" defaultOpen={false}>
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-lg px-3 py-2 text-start text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronRight className="size-3.5 transition-transform group-aria-expanded:rotate-90" />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3 pt-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

export function TextWithSuggest({
  value,
  suggestions,
  onChange,
  placeholder,
  className,
  labels = {},
}: {
  value: string;
  suggestions: string[];
  onChange(v: string): void;
  placeholder?: string;
  className?: string;
  labels?: Record<string, string>;
}) {
  const listId = useId();
  const id = suggestions.length ? listId : undefined;
  return (
    <>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        list={id}
        placeholder={placeholder}
        className={className}
      />
      {labels[value] && labels[value] !== value && (
        <span className="text-xs text-muted-foreground">{labels[value]}</span>
      )}
      {id && (
        <datalist id={id}>
          {suggestions.map((s) => (
            <option key={s} value={s} label={labels[s]} />
          ))}
        </datalist>
      )}
    </>
  );
}

const parseScalar = (text: string): unknown => {
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text.trim() !== '' && !Number.isNaN(Number(text))) return Number(text);
  return text;
};

/** 单个控件（不含标题） */
export function ControlInput({
  control,
  value,
  flowId,
  optional,
  onChange,
  primaryItemKeys,
}: {
  control: Control;
  value: unknown;
  flowId: string;
  optional?: boolean;
  onChange(value: unknown): void;
  primaryItemKeys?: readonly string[];
}) {
  const project = useProject();
  const ctx: EditorContext = project.context(flowId);
  const clear = (v: unknown) => (optional && (v === '' || v === undefined) ? undefined : v);
  const emptyList = (l: unknown) => (optional && !asList(l).length ? undefined : l);

  switch (control.kind) {
    case 'text':
      return control.multiline ? (
        <Textarea
          value={asText(value)}
          onChange={(e) => onChange(clear(e.target.value))}
          placeholder={control.placeholder}
        />
      ) : (
        <TextWithSuggest
          value={asText(value)}
          suggestions={control.suggest?.(ctx) ?? []}
          labels={control.labels?.(ctx) ?? {}}
          onChange={(v) => onChange(clear(v))}
          {...(control.placeholder ? { placeholder: control.placeholder } : {})}
        />
      );
    case 'number':
      return (
        <Input
          type="number"
          step={control.integer ? 1 : 'any'}
          min={control.min}
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? (clear(undefined) ?? 0) : Number(e.target.value))}
        />
      );
    case 'scalar':
      return (
        <Input
          value={asText(value)}
          onChange={(e) => onChange(parseScalar(e.target.value))}
          placeholder="true / false / 数字 / 文字"
        />
      );
    case 'select':
      return (
        <Choice
          value={asText(value)}
          options={control.options(ctx)}
          onChange={(v) => onChange(clear(v))}
          {...(optional ? { empty: '（不设）' } : {})}
        />
      );
    case 'character':
      return (
        <Choice
          value={asText(value)}
          options={ctx.characters.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(v) => onChange(clear(v))}
          {...(optional || !ctx.characters.length
            ? { empty: ctx.characters.length ? '（不设）' : '（还没有角色）' }
            : {})}
        />
      );
    case 'flow':
      return (
        <div className="flex items-center gap-2">
          <Choice
            value={asText(value)}
            options={ctx.flows.filter((f) => f.id).map((f) => ({ value: f.id, label: flowName(ctx, f.id) }))}
            onChange={(v) => onChange(clear(v))}
          />
          {asText(value) && findFlow(project.values, asText(value)) && (
            <Button
              variant="ghost"
              size="icon-sm"
              render={<a href={`#/p/${project.dir}/f/${asText(value)}`} title="打开这张剧情图" />}
              nativeButton={false}
            >
              <ExternalLink />
            </Button>
          )}
        </div>
      );
    case 'asset':
      return <AssetInput value={asText(value)} types={control.types} onChange={(v) => onChange(clear(v))} />;
    case 'condition':
      return <SentenceCondition value={asText(value)} flowId={flowId} onChange={(v) => onChange(clear(v))} />;
    case 'effects':
      return (
        <EffectsEditor
          value={asList(value)}
          flowId={flowId}
          onChange={(list) => onChange(optional && !list.length ? undefined : list)}
        />
      );
    case 'script':
      return (
        <ScriptEditor
          value={asList(value)}
          flowId={flowId}
          onChange={(list) => onChange(optional && !list.length ? undefined : list)}
        />
      );
    case 'port': {
      const flow = findFlow(project.values, flowId)?.flow ?? {};
      const ids = Object.keys(nodesOf(flow));
      return (
        <Choice
          value={optional ? asText(value) : asText(value) || END}
          {...(optional ? { empty: '（不设）' } : {})}
          options={[
            { value: END, label: '（播完本图）' },
            ...ids.map((id) => ({
              value: id,
              label: asText(nodesOf(flow)[id]?.title) ? `${asText(nodesOf(flow)[id]?.title)}（${id}）` : id,
            })),
          ]}
          onChange={(v) => onChange(clear(v))}
        />
      );
    }
    case 'list':
      return (
        <ListEditor
          control={control}
          value={asList(value)}
          flowId={flowId}
          onChange={(l) => onChange(emptyList(l))}
          ctx={ctx}
          {...(primaryItemKeys ? { primaryItemKeys } : {})}
        />
      );
    case 'items':
      return (
        <ItemsEditor
          control={control}
          value={value}
          flowId={flowId}
          ctx={ctx}
          onChange={(l) => onChange(emptyList(l))}
        />
      );
    case 'tags':
      return (
        <TagsInput
          value={asList(value)}
          suggestions={control.suggest?.(ctx) ?? []}
          labels={control.labels?.(ctx) ?? {}}
          {...(control.placeholder ? { placeholder: control.placeholder } : {})}
          onChange={(l) => onChange(emptyList(l))}
        />
      );
    case 'boolean':
      return (
        <BooleanInput
          value={value}
          {...(control.label ? { label: control.label } : {})}
          onChange={(v) => onChange(optional && !v ? undefined : v)}
        />
      );
    case 'record':
      return (
        <RecordEditor
          control={control}
          value={value}
          flowId={flowId}
          ctx={ctx}
          onChange={(r) => onChange(optional && !Object.keys(r).length ? undefined : r)}
        />
      );
    case 'variant':
      return (
        <VariantEditor
          variants={control.variants}
          emptyLabel={control.emptyLabel}
          value={value}
          flowId={flowId}
          ctx={ctx}
          {...(optional ? { optional } : {})}
          onChange={onChange}
        />
      );
    case 'object':
      return optional ? (
        <OptionalBlock
          present={value !== undefined}
          label=""
          onAdd={() => onChange({})}
          onRemove={() => onChange(undefined)}
        >
          <ObjectEditor fields={control.fields} value={value} flowId={flowId} onChange={onChange} />
        </OptionalBlock>
      ) : (
        <ObjectEditor fields={control.fields} value={value} flowId={flowId} onChange={onChange} />
      );
    default:
      return null;
  }
}

function ListEditor({
  control,
  value,
  flowId,
  onChange,
  ctx,
  primaryItemKeys,
}: {
  control: Extract<Control, { kind: 'list' }>;
  value: unknown[];
  flowId: string;
  onChange(v: unknown): void;
  ctx: EditorContext;
  primaryItemKeys?: readonly string[];
}) {
  const min = control.min ?? 0;
  const primary = primaryItemKeys ? control.item.filter((field) => primaryItemKeys.includes(field.key)) : control.item;
  const more = primaryItemKeys ? control.item.filter((field) => !primaryItemKeys.includes(field.key)) : [];
  const field = (f: FieldDecl, item: unknown, i: number) => (
    <FieldEditor
      key={f.key}
      field={f}
      value={asRecord(item)[f.key]}
      flowId={flowId}
      onChange={(v) => onChange(setIn(value, [i, f.key], v))}
    />
  );
  return (
    <div className="flex flex-col gap-2">
      {value.map((item, i) => (
        <div className="rounded-lg border p-3 pb-0" key={i}>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium">
              {control.itemLabel} {i + 1}
            </span>
            <span className="flex gap-0.5">
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={i === 0}
                onClick={() => onChange(move(value, i, i - 1))}
                title="上移"
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={i === value.length - 1}
                onClick={() => onChange(move(value, i, i + 1))}
                title="下移"
              >
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={value.length <= min}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                title="删除"
              >
                <X />
              </Button>
            </span>
          </div>
          {primary.map((f) => field(f, item, i))}
          {more.length > 0 && <MoreSettings label="条件与效果">{more.map((f) => field(f, item, i))}</MoreSettings>}
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange(insertAt(value, value.length, control.create(ctx, value.length)))}
      >
        <Plus />
        添加{control.itemLabel}
      </Button>
    </div>
  );
}

export function FieldEditor({ field, value, flowId, onChange, primaryItemKeys }: FieldProps) {
  return (
    <div className="mb-3 flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">
        {field.label}
        {field.optional && <span className="font-normal">（可不填）</span>}
      </span>
      <ControlInput
        control={field.control}
        value={value}
        flowId={flowId}
        onChange={onChange}
        {...(field.optional ? { optional: true } : {})}
        {...(primaryItemKeys ? { primaryItemKeys } : {})}
      />
      {field.hint && <span className="text-xs text-muted-foreground">{field.hint}</span>}
    </div>
  );
}
