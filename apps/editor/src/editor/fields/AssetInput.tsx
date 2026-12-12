/**
 * 选素材的输入框：从素材库里挑，或直接新建一个占位素材（编号自动生成，只写描述），
 * 素材清单和剧情一起改，算一步撤销。填了素材库里没有的编号时，可以一键登记为占位素材。
 */
import { useId, useState } from 'react';
import { Hash, Plus } from 'lucide-react';
import { asText } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@studio/ui/components/dialog';
import { Input } from '@studio/ui/components/input';
import { Textarea } from '@studio/ui/components/textarea';
import { cn } from '@studio/ui/lib/utils';
import {
  ASSET_TYPE_LABELS,
  addPlaceholder,
  assetInfo,
  assetLabel,
  assetRefs,
  nextAssetId,
} from '../../model/assets.ts';
import { Choice, Field } from '../../ui/parts.tsx';
import { useProject } from '../context.ts';

export function AssetInput({
  value,
  types,
  onChange,
  placeholder = '素材 id',
  compact,
  className,
}: {
  value: string;
  /** 可选的素材类型；新建占位时用第一种 */
  types: readonly string[];
  onChange(v: string): void;
  placeholder?: string;
  /** 窄的位置（如台词后的配音）：不显示下方的说明，只用颜色和提示 */
  compact?: boolean;
  className?: string;
}) {
  const { values, store } = useProject();
  const listId = useId();
  const [creating, setCreating] = useState(false);
  const [byId, setById] = useState(false);
  const type = types[0] ?? 'image';
  const label = ASSET_TYPE_LABELS[type] ?? '素材';
  const options = assetRefs(values).filter((a) => a.id && types.includes(asText(a.value.type)));
  const info = value ? assetInfo(values, value) : null;
  const missing = !!info && !info.registered;
  const note = !info
    ? ''
    : missing
      ? `素材库里没有「${value}」`
      : info.status === 'placeholder'
        ? `占位${info.description ? ` · ${info.description}` : ''}`
        : info.description;

  /** 登记占位素材并填进来，一步撤销 */
  const create = (description: string, id?: string, name?: string) => {
    const latest = store.values();
    const made = addPlaceholder(latest, type, description, id, name);
    store.together(`新建占位${label}`, made.edits, () => onChange(made.id));
  };

  return (
    <span className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      <span className="flex min-w-0 items-center gap-1">
        {byId ? (
          <Input
            value={value}
            list={listId}
            placeholder={placeholder}
            title={note || undefined}
            className={cn('min-w-0 flex-1', missing && 'border-amber-500/70')}
            onChange={(e) => onChange(e.target.value)}
            aria-label={`${label}唯一标识`}
          />
        ) : (
          <Choice
            value={value}
            options={options.map((a) => ({
              value: a.id,
              label: assetLabel(a.value) === a.id ? a.id : `${assetLabel(a.value)}（${a.id}）`,
            }))}
            empty={`选择${label}`}
            className="min-w-0 flex-1"
            onChange={onChange}
          />
        )}
        <datalist id={listId}>
          {options.map((a) => (
            <option key={a.id} value={a.id} label={assetLabel(a.value)} />
          ))}
        </datalist>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          title={byId ? '按名称选择素材' : '按唯一标识填写'}
          aria-label={byId ? '按名称选择素材' : '按唯一标识填写'}
          onClick={() => setById(!byId)}
        >
          <Hash />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          title={missing ? `把「${value}」登记为占位${label}` : `新建占位${label}（素材库里还没有时用）`}
          onClick={() => (missing ? create('', value) : setCreating(true))}
        >
          <Plus />
        </Button>
      </span>
      {!compact && note && (
        <span
          className={cn(
            'flex min-w-0 items-baseline gap-1.5 text-xs',
            missing ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground',
          )}
        >
          <span className="truncate" title={note}>
            {note}
          </span>
          {missing && (
            <button type="button" className="shrink-0 underline" onClick={() => create('', value)}>
              登记为占位{label}
            </button>
          )}
        </span>
      )}
      {creating && (
        <CreateDialog
          label={label}
          example={EXAMPLES[type] ?? '雨夜的码头，远处有汽笛'}
          nextId={nextAssetId(values, type)}
          onCreate={(name, description) => create(description, undefined, name)}
          onClose={() => setCreating(false)}
        />
      )}
    </span>
  );
}

/** 新建对话框里的示例描述，按素材类型 */
const EXAMPLES: Record<string, string> = {
  bg: '雨夜的码头，远处有汽笛',
  image: '泛黄的合影，边角卷起',
  portrait: '林晚，便装，微笑',
  video: '两人在雨里对峙，镜头慢慢推近',
  bgm: '低沉的大提琴，紧张感慢慢上来',
  sfx: '铁门关上的回响',
  voice: '轻声、带点犹豫',
};

function CreateDialog({
  label,
  example,
  nextId,
  onCreate,
  onClose,
}: {
  label: string;
  example: string;
  nextId: string;
  onCreate(name: string, description: string): void;
  onClose(): void;
}) {
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const submit = () => {
    if (!name.trim()) return;
    onCreate(name.trim(), text);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建占位{label}</DialogTitle>
          <DialogDescription>
            先用占位顶上，素材库里同步登记一条（编号 {nextId}，自动生成）。描述会进素材需求清单，给做{label}的人看；
            做好的文件按编号导回后自动替换。
          </DialogDescription>
        </DialogHeader>
        <Field label="素材名称" hint="名称可修改，唯一标识自动生成；改名称不会影响剧情引用。">
          <Input autoFocus value={name} placeholder={`如：${example}`} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="内容描述（可不填）">
          <Textarea
            value={text}
            placeholder={`写一句${label}的内容，如“${example}”`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
        </Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button disabled={!name.trim()} onClick={submit}>
            新建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
