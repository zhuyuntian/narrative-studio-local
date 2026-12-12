/**
 * 句子式条件：一行一个句子（"林晚的信任达到 30""从第 6 天起"），选"全部满足 / 任一满足"，可以嵌一层分组。
 * 拼不成句子的部分显示翻译好的说法，可以单独改写法；也可以整个切到"高级：直接写表达式"。
 * 存回去仍是表达式（见 model/condition.ts）。
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { asText, parseExpr } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@studio/ui/components/select';
import {
  conditionText,
  isGroup,
  parseCondition,
  printExpr,
  rowText,
  serializeCondition,
  type CmpOp,
  type Group,
  type Item,
  type Row,
} from '../../model/condition.ts';
import { namesOf, type Names } from '../../model/names.ts';
import { findFlow, flowRefs } from '../../model/project.ts';
import { Choice } from '../../ui/parts.tsx';
import { useProject } from '../context.ts';
import { ConditionInput } from './ConditionInput.tsx';

interface Props {
  value: string;
  flowId: string;
  onChange(v: string): void;
}

type Kind = Exclude<Row['t'], 'raw'>;

export function SentenceCondition({ value, flowId, onChange }: Props) {
  const { values } = useProject();
  const names = useMemo(() => namesOf(values), [values]);
  const owner = asText(findFlow(values, flowId)?.flow.owner) || undefined;
  const parsed = useMemo(() => parseCondition(value, names), [value, names]);
  const [advanced, setAdvanced] = useState(false);
  const flows = useMemo(
    () =>
      flowRefs(values)
        .map((f) => f.id)
        .filter(Boolean),
    [values],
  );

  const kinds: { key: Kind; label: string }[] = [
    { key: 'stat', label: '数值达到 / 低于' },
    ...(names.partnerVar ? [{ key: 'partner' as const, label: `有没有${names.partnerWord}` }] : []),
    ...(names.stages.length ? [{ key: 'stage' as const, label: '关系阶段' }] : []),
    { key: 'seen', label: '看过 / 没看过' },
    { key: 'flag', label: '开关' },
    { key: 'day', label: '天数' },
  ];
  const ctx: RowCtx = { names, owner, flows, kinds };

  if (advanced || !parsed) {
    return (
      <div className="flex flex-col gap-1">
        <ConditionInput value={value} flowId={flowId} onChange={onChange} />
        {parsed && (
          <button
            type="button"
            className="self-start text-xs text-primary hover:underline"
            onClick={() => setAdvanced(false)}
          >
            改回按句子填写
          </button>
        )}
        {!parsed && value.trim() && (
          <span className="text-xs text-muted-foreground">写法改对后可以切回按句子填写。</span>
        )}
      </div>
    );
  }

  const put = (g: Group) => onChange(serializeCondition(g, names));
  const sentence = conditionText(value, names, owner);

  return (
    <div className="sentence-cond">
      <GroupEditor group={parsed} top ctx={ctx} onChange={put} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <button type="button" className="text-primary hover:underline" onClick={() => setAdvanced(true)}>
          高级：直接写表达式
        </button>
      </div>
      {parsed.items.length > 0 && sentence && <p className="sentence-read">读作：{sentence}</p>}
    </div>
  );
}

interface RowCtx {
  names: Names;
  owner: string | undefined;
  flows: string[];
  kinds: { key: Kind; label: string }[];
}

function GroupEditor({
  group,
  top,
  ctx,
  onChange,
}: {
  group: Group;
  top?: boolean;
  ctx: RowCtx;
  onChange(g: Group): void;
}) {
  const setItem = (i: number, item: Item | null) =>
    onChange({
      ...group,
      items: item ? group.items.map((x, j) => (j === i ? item : x)) : group.items.filter((_, j) => j !== i),
    });
  const add = (item: Item) => onChange({ ...group, items: [...group.items, item] });

  return (
    <div className={top ? 'flex flex-col gap-1.5' : 'sentence-group'}>
      {(group.items.length > 1 || !top) && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="w-28">
            <Choice
              size="sm"
              value={group.all ? 'all' : 'any'}
              options={[
                { value: 'all', label: '全部满足' },
                { value: 'any', label: '任一满足' },
              ]}
              onChange={(v) => onChange({ ...group, all: v === 'all' })}
            />
          </span>
          {top ? '下面的条件' : '这一组里的条件'}
        </div>
      )}
      {top && !group.items.length && <p className="text-xs text-muted-foreground">没有条件：总是成立。</p>}
      {group.items.map((item, i) =>
        isGroup(item) ? (
          <div key={i} className="relative">
            <GroupEditor group={item} ctx={ctx} onChange={(g) => setItem(i, g)} />
            <Button
              variant="ghost"
              size="icon-xs"
              className="absolute top-1 right-1"
              title="删除这一组"
              onClick={() => setItem(i, null)}
            >
              <X />
            </Button>
          </div>
        ) : (
          <RowEditor key={i} row={item} ctx={ctx} onChange={(r) => setItem(i, r)} />
        ),
      )}
      <div className="flex flex-wrap gap-1.5">
        <AddMenu label={top ? '添加条件' : '组里加条件'} kinds={ctx.kinds} onPick={(k) => add(newRow(k, ctx))} />
        {top && (
          <Button
            variant="outline"
            size="xs"
            title={`一组条件里${group.all ? '任一' : '全部'}满足即可`}
            onClick={() => add({ all: !group.all, items: [newRow('stat', ctx)] })}
          >
            <Plus />
            添加一组
          </Button>
        )}
      </div>
    </div>
  );
}

function AddMenu({ label, kinds, onPick }: { label: string; kinds: RowCtx['kinds']; onPick(k: Kind): void }) {
  return (
    <Select value={null} onValueChange={(v) => v && onPick(v as Kind)}>
      <SelectTrigger size="sm" className="h-6 gap-1 px-2 text-xs">
        <Plus className="size-3" />
        {label}
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {kinds.map((k) => (
          <SelectItem key={k.key} value={k.key}>
            {k.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function statOptions(ctx: RowCtx): { value: string; label: string }[] {
  const { names } = ctx;
  const people = names.character;
  const out: { value: string; label: string }[] = [];
  const chars = charactersOf(ctx);
  for (const c of chars)
    for (const s of names.stats) out.push({ value: `${c}.${s}`, label: `${people(c)}的${names.stat(s)}` });
  return out;
}

const charactersOf = (ctx: RowCtx): string[] => ctx.names.characterIds;

function newRow(kind: Kind, ctx: RowCtx): Row {
  const { names } = ctx;
  const first = charactersOf(ctx)[0] ?? '';
  switch (kind) {
    case 'stat':
      return { t: 'stat', path: first && names.stats[0] ? [first, names.stats[0]] : ['day'], op: '>=', value: 0 };
    case 'day':
      return { t: 'day', op: '>=', value: 1 };
    case 'partner':
      return { t: 'partner', op: '==', value: 'none' };
    case 'stage':
      return { t: 'stage', path: [first, 'stage'], op: '==', value: names.stages[0] ?? '' };
    case 'seen':
      return { t: 'seen', flow: ctx.flows[0] ?? '', seen: false };
    case 'flag':
      return { t: 'flag', who: '', name: '', op: '==', value: true };
  }
}

const CMP: { value: CmpOp; label: string }[] = [
  { value: '>=', label: '达到' },
  { value: '>', label: '高于' },
  { value: '<=', label: '不超过' },
  { value: '<', label: '低于' },
  { value: '==', label: '等于' },
  { value: '!=', label: '不等于' },
];

function NumberBox({ value, onChange }: { value: number; onChange(v: number): void }) {
  return (
    <Input
      type="number"
      className="h-7 w-16 shrink-0 px-1.5"
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    />
  );
}

function RowEditor({ row, ctx, onChange }: { row: Row; ctx: RowCtx; onChange(r: Row | null): void }) {
  const { names, owner } = ctx;
  const remove = (
    <Button
      variant="ghost"
      size="icon-xs"
      className="ms-auto shrink-0"
      title="删除这个条件"
      onClick={() => onChange(null)}
    >
      <X />
    </Button>
  );
  const people = charactersOf(ctx).map((c) => ({ value: c, label: names.character(c) }));
  let body;
  switch (row.t) {
    case 'stat': {
      const key = row.path.join('.');
      const options = statOptions(ctx);
      if (!options.some((o) => o.value === key)) options.unshift({ value: key, label: names.path(row.path, owner) });
      body = (
        <>
          <Choice size="sm" value={key} options={options} onChange={(v) => onChange({ ...row, path: v.split('.') })} />
          <span className="w-20 shrink-0">
            <Choice size="sm" value={row.op} options={CMP} onChange={(v) => onChange({ ...row, op: v as CmpOp })} />
          </span>
          <NumberBox value={row.value} onChange={(v) => onChange({ ...row, value: v })} />
        </>
      );
      break;
    }
    case 'day':
      body = (
        <>
          <span className="w-28 shrink-0">
            <Choice
              size="sm"
              value={row.op}
              options={[
                { value: '>=', label: '从第几天起' },
                { value: '<=', label: '到第几天为止' },
                { value: '==', label: '正好第几天' },
              ]}
              onChange={(v) => onChange({ ...row, op: v as '>=' | '<=' | '==' })}
            />
          </span>
          <span className="text-xs">第</span>
          <NumberBox value={row.value} onChange={(v) => onChange({ ...row, value: v })} />
          <span className="text-xs">天</span>
        </>
      );
      break;
    case 'partner': {
      const w = names.partnerWord;
      const options = [
        { value: '==:none', label: `没有${w}` },
        { value: '!=:none', label: `有${w}` },
        ...people.flatMap((p) => [
          { value: `==:${p.value}`, label: `${w}是${p.label}` },
          { value: `!=:${p.value}`, label: `${w}不是${p.label}` },
        ]),
      ];
      body = (
        <Choice
          size="sm"
          value={`${row.op}:${row.value}`}
          options={options}
          onChange={(v) => {
            const [op, ...rest] = v.split(':');
            onChange({ ...row, op: op === '!=' ? '!=' : '==', value: rest.join(':') });
          }}
        />
      );
      break;
    }
    case 'stage': {
      const who = row.path.length === 2 ? (row.path[0] ?? '') : '';
      const whoOptions = [...(who ? [] : [{ value: '', label: '这个角色' }]), ...people];
      body = (
        <>
          <span className="w-20 shrink-0">
            <Choice
              size="sm"
              value={who}
              options={whoOptions}
              onChange={(v) => onChange({ ...row, path: v ? [v, 'stage'] : ['stage'] })}
            />
          </span>
          <span className="w-20 shrink-0">
            <Choice
              size="sm"
              value={row.op}
              options={[
                { value: '==', label: '处在' },
                { value: '!=', label: '不在' },
              ]}
              onChange={(v) => onChange({ ...row, op: v === '!=' ? '!=' : '==' })}
            />
          </span>
          <Choice
            size="sm"
            value={row.value}
            options={names.stages.map((s) => ({ value: s, label: names.stage(s) }))}
            onChange={(v) => onChange({ ...row, value: v })}
          />
        </>
      );
      break;
    }
    case 'seen':
      body = (
        <>
          <span className="w-24 shrink-0">
            <Choice
              size="sm"
              value={row.seen ? 'yes' : 'no'}
              options={[
                { value: 'no', label: '没看过' },
                { value: 'yes', label: '看过' },
              ]}
              onChange={(v) => onChange({ ...row, seen: v === 'yes' })}
            />
          </span>
          <Choice
            size="sm"
            value={row.flow}
            options={ctx.flows.map((f) => ({ value: f, label: names.flow(f) }))}
            onChange={(v) => onChange({ ...row, flow: v })}
          />
        </>
      );
      break;
    case 'flag': {
      const state = row.value === true ? (row.op === '==' ? 'on' : 'off') : row.op === '==' ? 'is' : 'not';
      body = (
        <>
          <span className="w-20 shrink-0">
            <Choice
              size="sm"
              value={row.who}
              options={[{ value: '', label: '全局' }, ...people]}
              onChange={(v) => onChange({ ...row, who: v })}
            />
          </span>
          <Input
            className="h-7 min-w-0 flex-1 px-1.5 font-mono text-xs md:text-xs"
            placeholder="开关名"
            value={row.name}
            onChange={(e) => onChange({ ...row, name: e.target.value })}
          />
          <span className="w-20 shrink-0">
            <Choice
              size="sm"
              value={state}
              options={[
                { value: 'on', label: '已打开' },
                { value: 'off', label: '没打开' },
                { value: 'is', label: '是' },
                { value: 'not', label: '不是' },
              ]}
              onChange={(v) =>
                onChange({
                  ...row,
                  op: v === 'off' || v === 'not' ? '!=' : '==',
                  value: v === 'on' || v === 'off' ? true : row.value === true ? '' : row.value,
                })
              }
            />
          </span>
          {row.value !== true && (
            <Input
              className="h-7 w-20 shrink-0 px-1.5 text-xs md:text-xs"
              placeholder="值"
              value={String(row.value)}
              onChange={(e) => {
                const v = e.target.value;
                onChange({ ...row, value: v !== '' && Number.isFinite(Number(v)) ? Number(v) : v });
              }}
            />
          )}
        </>
      );
      break;
    }
    case 'raw':
      return <RawRow row={row} ctx={ctx} onChange={onChange} remove={remove} />;
  }
  return (
    <div className="sentence-row">
      {body}
      {remove}
    </div>
  );
}

/** 拼不成句子的一段：显示说法，可以单独改写法 */
function RawRow({
  row,
  ctx,
  onChange,
  remove,
}: {
  row: Extract<Row, { t: 'raw' }>;
  ctx: RowCtx;
  onChange(r: Row | null): void;
  remove: ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? printExpr(row.node);
  let error: string | null = null;
  if (draft !== null) {
    try {
      parseExpr(draft);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  return (
    <div className="sentence-row raw">
      <div className="min-w-0 flex-1">
        <p className="text-xs">{rowText(row, ctx.names, ctx.owner)}</p>
        <Input
          className="mt-1 h-7 px-1.5 font-mono text-xs md:text-xs"
          aria-invalid={!!error}
          value={text}
          spellCheck={false}
          onChange={(e) => {
            const v = e.target.value;
            setDraft(v);
            try {
              onChange({ t: 'raw', node: parseExpr(v) });
              setDraft(null);
            } catch {
              // 写到一半：先留在输入框里
            }
          }}
        />
        {error && <span className="text-xs text-destructive">写法有误：{error}</span>}
      </div>
      {remove}
    </div>
  );
}
