/** 新建剧情图：填标题、分类，标识自动生成（可改）。给了 chapterId 时作为小节加到那一章末尾 */
import { useId, useState, type FormEvent } from 'react';
import { ID_PATTERN } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { kindName } from '../labels.ts';
import { createSection, groupFlows, ordinal, termsOf, unitWords } from '../model/chapters.ts';
import { asText } from '@studio/kernel';
import { createFlow, flowRefs, freeFlowId, knownKinds } from '../model/project.ts';
import { flowHref } from '../route.ts';
import { Field } from '../ui/parts.tsx';
import { useProject } from './context.ts';

export function NewFlowForm({
  onDone,
  chapterId,
  onCreated,
}: {
  onDone?: () => void;
  /** 作为小节加到这一章末尾 */
  chapterId?: string;
  /** 建好以后不跳转，交给调用方（如章画布选中新卡片） */
  onCreated?: (id: string) => void;
}) {
  const { dir, store, values } = useProject();
  const kindsId = useId();
  const group = chapterId ? groupFlows(values).chapters.find((g) => g.chapter.id === chapterId) : undefined;
  const terms = termsOf(values);
  const [title, setTitle] = useState('');
  // 小节默认沿用这一章已有小节的分类
  const [kind, setKind] = useState(() => asText(group?.sections[0]?.flow.kind) || 'chapter');
  const [id, setId] = useState('');
  // 小节的标识跟着章走：ch2_s1、ch2_s2……
  const auto = freeFlowId(values, chapterId ? `${chapterId}_s` : kind || 'flow');
  const finalId = id.trim() || auto;
  const taken = flowRefs(values).some((f) => f.id === finalId) || `flows/${finalId}.yaml` in values;
  const problem = !ID_PATTERN.test(finalId)
    ? '标识只能用小写字母、数字、下划线'
    : taken
      ? `已经有 ${finalId}`
      : !ID_PATTERN.test(kind)
        ? '分类只能用小写字母、数字、下划线'
        : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    const spec = { id: finalId, title: title.trim() || finalId, kind };
    if (chapterId) store.apply(`新建${terms.section}`, createSection(values, chapterId, spec));
    else store.apply(`新建${unitWords(values).name}`, createFlow(values, spec));
    onDone?.();
    if (onCreated) onCreated(finalId);
    else window.location.hash = flowHref(dir, finalId);
  };

  return (
    <form onSubmit={submit}>
      {group && (
        <p className="mb-2 text-xs text-muted-foreground">
          加到{ordinal(terms.chapter, group.index)} {group.chapter.title}，作为
          {ordinal(terms.section, group.sections.length)}
        </p>
      )}
      <Field label="标题">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={group ? '如：码头' : '如：第三章 重逢'}
          autoFocus
        />
      </Field>
      <Field label="分类">
        <Input list={kindsId} value={kind} onChange={(e) => setKind(e.target.value)} />
        <datalist id={kindsId}>
          {knownKinds(values).map((k) => (
            <option key={k} value={k}>
              {kindName(k)}
            </option>
          ))}
        </datalist>
      </Field>
      <Field label="标识（文件名，建好后不能改）" error={problem}>
        <Input value={id} onChange={(e) => setId(e.target.value)} placeholder={auto} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!!problem}>
          新建并打开
        </Button>
        {onDone && (
          <Button type="button" variant="outline" size="sm" onClick={onDone}>
            取消
          </Button>
        )}
      </div>
    </form>
  );
}
