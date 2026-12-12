/** 属性面板和快捷编辑共用字段排列：选择节点先显示提示、选项文字与去向。 */
import type { FieldDecl } from '@studio/kernel';
import type { Raw } from '../model/project.ts';
import { FieldEditor, MoreSettings } from './fields/FieldEditor.tsx';

export function NodeFields({
  fields,
  node,
  flowId,
  onChange,
}: {
  fields: FieldDecl[];
  node: Raw;
  flowId: string;
  onChange(key: string, value: unknown): void;
}) {
  const choice = node.type === 'choice';
  const primary = choice ? fields.filter((field) => field.key === 'prompt' || field.key === 'options') : fields;
  const more = choice ? fields.filter((field) => field.key !== 'prompt' && field.key !== 'options') : [];
  const render = (field: FieldDecl) => (
    <FieldEditor
      key={field.key}
      field={field}
      value={node[field.key]}
      flowId={flowId}
      onChange={(value) => onChange(field.key, value)}
      {...(choice && field.key === 'options' ? { primaryItemKeys: ['text', 'next'] } : {})}
    />
  );
  return (
    <>
      {primary.map(render)}
      {more.length > 0 && <MoreSettings label="更多设置（视频与限时）">{more.map(render)}</MoreSettings>}
    </>
  );
}
