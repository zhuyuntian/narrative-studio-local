/** 效果列表：每条效果选种类，再按种类的字段声明填写 */
import { Plus, X } from 'lucide-react';
import { asRecord } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { insertAt, setIn } from '../../model/paths.ts';
import { Choice } from '../../ui/parts.tsx';
import { useProject } from '../context.ts';
import { ControlInput } from './FieldEditor.tsx';

const kindOf = (effect: unknown): string => Object.keys(asRecord(effect))[0] ?? '';

/** 一条效果（对象里唯一那个键决定种类） */
export function EffectRow({
  value,
  flowId,
  onChange,
  onRemove,
}: {
  value: unknown;
  flowId: string;
  onChange(v: unknown): void;
  onRemove?: () => void;
}) {
  const project = useProject();
  const kind = kindOf(value);
  const editor = project.effectEditors.get(kind);
  const spec = asRecord(asRecord(value)[kind]);
  const kinds = [...project.effectEditors.entries()].map(([k, e]) => ({ value: k, label: e.label }));
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-2.5">
      <div className="flex items-center gap-1.5">
        <Choice
          value={kind}
          options={kinds}
          size="sm"
          onChange={(k) => {
            const next = project.effectEditors.get(k);
            if (next) onChange({ [k]: next.create(project.context(flowId)) });
          }}
        />
        {onRemove && (
          <Button variant="ghost" size="icon-sm" onClick={onRemove} title="删除这条效果">
            <X />
          </Button>
        )}
      </div>
      {editor?.fields.map((f) => (
        <div key={f.key} className="grid grid-cols-[48px_minmax(0,1fr)] items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{f.label}</span>
          <ControlInput
            control={f.control}
            value={spec[f.key]}
            flowId={flowId}
            onChange={(v) => onChange({ [kind]: setIn(spec, [f.key], v) })}
            {...(f.optional ? { optional: true } : {})}
          />
        </div>
      ))}
    </div>
  );
}

export function EffectsEditor({
  value,
  flowId,
  onChange,
}: {
  value: unknown[];
  flowId: string;
  onChange(list: unknown[]): void;
}) {
  const project = useProject();
  const add = () => {
    const [first] = [...project.effectEditors.entries()];
    if (first) onChange(insertAt(value, value.length, { [first[0]]: first[1].create(project.context(flowId)) }));
  };
  return (
    <div className="flex flex-col gap-2">
      {value.map((effect, i) => (
        <EffectRow
          key={i}
          value={effect}
          flowId={flowId}
          onChange={(v) => onChange(setIn(value, [i], v) as unknown[])}
          onRemove={() => onChange(value.filter((_, j) => j !== i))}
        />
      ))}
      <Button variant="outline" size="sm" className="self-start" onClick={add}>
        <Plus />
        添加效果
      </Button>
    </div>
  );
}
