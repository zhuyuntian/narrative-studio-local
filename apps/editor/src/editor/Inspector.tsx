/** 属性面板：选中一个节点时编辑节点；什么都没选时编辑整张剧情图 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Flag, Play, Plus, Trash2 } from 'lucide-react';
import { asRecord, asText, COMMON_OWNER, type ModuleDef, type NodeEditor } from '@studio/kernel';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { Separator } from '@studio/ui/components/separator';
import { Textarea } from '@studio/ui/components/textarea';
import { kindName } from '../labels.ts';
import { nodeIdProblem, nodesOf, updateNode } from '../model/flow-ops.ts';
import { issuesOfFlow } from '../model/issues.ts';
import { setIn } from '../model/paths.ts';
import { characters, enabledIds, flowLabel, knownKinds, manifestOf, type FlowRef, type Raw } from '../model/project.ts';
import {
  chapterEdit,
  chaptersOf,
  ordinal,
  placeSection,
  removeSection,
  sectionPlace,
  termsOf,
  unitWords,
} from '../model/chapters.ts';
import { playHref, projectHref } from '../route.ts';
import { Choice, Confirm, Field } from '../ui/parts.tsx';
import type { FlowActions } from './actions.ts';
import { editFlow, useProject } from './context.ts';
import { ControlInput } from './fields/FieldEditor.tsx';
import { IssueList } from './IssueList.tsx';
import { PoolTrigger } from './PoolTrigger.tsx';
import { NodeFields } from './NodeFields.tsx';

interface Props {
  flowRef: FlowRef;
  selection: readonly string[];
  actions: FlowActions;
}

/** 节点名：失去焦点或回车时才改，改名时所有连线跟着改 */
function NodeIdInput({ flowRef, nodeId, actions }: { flowRef: FlowRef; nodeId: string; actions: FlowActions }) {
  const [draft, setDraft] = useState(nodeId);
  useEffect(() => setDraft(nodeId), [nodeId]);
  const problem = draft === nodeId ? null : nodeIdProblem(flowRef.flow, draft, nodeId);
  const commit = () => {
    if (draft === nodeId || problem) return setDraft(nodeId);
    actions.rename(nodeId, draft);
  };
  return (
    <Field label="节点名（连线用它指向这个节点）" error={problem}>
      <Input
        className="font-mono"
        value={draft}
        aria-invalid={!!problem}
        onChange={(e) => setDraft(e.target.value.trim())}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </Field>
  );
}

function PanelHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="sticky top-0 z-20 -mx-4 -mt-3 mb-3 flex items-center justify-between gap-2 border-b bg-background px-4 py-3">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function NodePanel({
  flowRef,
  nodeId,
  node,
  editor,
  actions,
}: {
  flowRef: FlowRef;
  nodeId: string;
  node: Raw;
  editor: NodeEditor | undefined;
  actions: FlowActions;
}) {
  const { store, issues, dir, defs } = useProject();
  const found = issuesOfFlow(issues, flowRef.id).nodes.get(nodeId) ?? [];
  const change = (path: (string | number)[], value: unknown, label = '修改节点') =>
    editFlow(
      store,
      flowRef.id,
      label,
      (flow) => updateNode(flow, nodeId, setIn(nodesOf(flow)[nodeId] ?? {}, path, value) as Raw),
      `${flowRef.id}/${nodeId}/${path.join('.')}`,
    );
  const meta = (key: 'title' | 'note', value: string) => change([key], value === '' ? undefined : value);

  return (
    <div className="px-4 py-3 pb-6">
      <PanelHead title={editor?.label ?? `未知节点类型：${asText(node.type)}`}>
        {flowRef.flow.start === nodeId ? (
          <Badge variant="secondary">开头</Badge>
        ) : (
          <Button variant="outline" size="xs" onClick={() => actions.setStart(nodeId)}>
            <Flag />
            设为开头
          </Button>
        )}
      </PanelHead>
      {editor ? (
        <p className="mb-3 text-xs text-muted-foreground">{editor.description}</p>
      ) : (
        <p className="mb-3 text-xs text-amber-700 dark:text-amber-400">
          工程没有启用提供这个节点的模块，只能删除或在文件里修改。
        </p>
      )}
      <IssueList dir={dir} issues={found} />
      <Field label="标题（只给作者看）">
        <Input value={asText(node.title)} onChange={(e) => meta('title', e.target.value)} placeholder={nodeId} />
      </Field>
      {editor && (
        <NodeFields
          fields={editor.fields}
          node={node}
          flowId={flowRef.id}
          onChange={(key, value) => change([key], value)}
        />
      )}
      {defs.map((d) => (
        <NodeModuleSection key={d.id} def={d} flowId={flowRef.id} nodeId={nodeId} node={node} />
      ))}
      <Field label="备注">
        <Textarea className="min-h-12" value={asText(node.note)} onChange={(e) => meta('note', e.target.value)} />
      </Field>
      <NodeIdInput flowRef={flowRef} nodeId={nodeId} actions={actions} />
      <Separator className="my-4" />
      <Button variant="destructive" size="sm" onClick={() => actions.remove([nodeId], [])}>
        <Trash2 />
        删除这个节点
      </Button>
    </div>
  );
}

/** 一个模块挂在节点上的数据（如回溯模块：结局节点的"失败后"） */
function NodeModuleSection({
  def,
  flowId,
  nodeId,
  node,
}: {
  def: ModuleDef;
  flowId: string;
  nodeId: string;
  node: Raw;
}) {
  const { store, context } = useProject();
  const editor = def.editor?.node?.[asText(node.type)];
  if (!editor) return null;
  const value = asRecord(node.ext)[def.id];
  const write = (v: unknown, label = `修改${editor.label}`) =>
    editFlow(
      store,
      flowId,
      label,
      (flow) => {
        const current = nodesOf(flow)[nodeId] ?? {};
        const ext = { ...asRecord(current.ext) };
        if (v === undefined) delete ext[def.id];
        else ext[def.id] = v;
        const next = { ...current };
        if (Object.keys(ext).length) next.ext = ext;
        else delete next.ext;
        return updateNode(flow, nodeId, next as Raw);
      },
      `${flowId}/${nodeId}/ext/${def.id}`,
    );
  return (
    <section className="mt-4 border-t pt-3">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{editor.label}</h3>
        <span className="text-xs text-muted-foreground">{def.editor?.label ?? def.id}</span>
        <span className="flex-1" />
        {value !== undefined && (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => write(undefined, `${editor.label}改回默认`)}
          >
            改回默认
          </Button>
        )}
      </div>
      {editor.description && <p className="mb-2 text-xs text-muted-foreground">{editor.description}</p>}
      {value === undefined ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => write(editor.create(context(flowId)), `设置${editor.label}`)}
        >
          <Plus />
          设置{editor.label}
        </Button>
      ) : (
        <ControlInput control={editor.control} value={value} flowId={flowId} onChange={(v) => write(v)} />
      )}
    </section>
  );
}

/** 一个模块挂在剧情图上的数据（事件触发条件、结局场景等） */
function FlowModuleSection({ def, flowRef }: { def: ModuleDef; flowRef: FlowRef }) {
  const { store, context, values } = useProject();
  const editor = def.editor?.flow;
  if (!editor) return null;
  const { id, flow } = flowRef;
  const value = asRecord(flow.ext)[def.id];
  const ctx = context(id);
  const expected = editor.expected?.(flow, ctx) ?? false;
  const write = (v: unknown, label = `修改${editor.label}`) =>
    editFlow(store, id, label, (f) => setIn(f, ['ext', def.id], v) as Raw, `${id}/ext/${def.id}`);
  return (
    <section className="mt-5 border-t pt-4">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{editor.label}</h3>
        <span className="text-xs text-muted-foreground">{def.editor?.label ?? def.id}</span>
        <span className="flex-1" />
        {value !== undefined && (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => write(undefined, `移除${editor.label}`)}
          >
            移除
          </Button>
        )}
      </div>
      {editor.description && <p className="mb-2 text-xs text-muted-foreground">{editor.description}</p>}
      {value === undefined ? (
        <>
          {expected && (
            <p className="mb-2 text-xs text-amber-700 dark:text-amber-400">这类剧情图通常需要填写{editor.label}。</p>
          )}
          <Button variant="outline" size="sm" onClick={() => write(editor.create(ctx), `加上${editor.label}`)}>
            <Plus />
            加上{editor.label}
          </Button>
        </>
      ) : def.id === 'pool' && enabledIds(values).includes('calendar') ? (
        <PoolTrigger def={def} flowRef={flowRef} />
      ) : (
        <ControlInput control={editor.control} value={value} flowId={id} onChange={(v) => write(v)} />
      )}
    </section>
  );
}

function FlowPanel({ flowRef }: { flowRef: FlowRef }) {
  const { store, values, issues, dir, defs } = useProject();
  const kindsId = useId();
  const [confirming, setConfirming] = useState(false);
  const { flow, id } = flowRef;
  const manifest = manifestOf(values);
  const found = issuesOfFlow(issues, id).flow;
  const set = (key: string, value: unknown, label = '修改剧情图') =>
    editFlow(
      store,
      id,
      label,
      (f) => (value === undefined ? (setIn(f, [key], undefined) as Raw) : { ...f, [key]: value }),
      `${id}/${key}`,
    );
  const owners = [
    { value: COMMON_OWNER, label: '通用（不属于任何角色）' },
    ...characters(values).map((c) => ({ value: c.id, label: c.name })),
  ];
  const nodeIds = Object.keys(nodesOf(flow));
  const unit = unitWords(values);
  const terms = termsOf(values);
  const chapterList = chaptersOf(values);
  const place = sectionPlace(values, id);

  const remove = () => {
    const { edits, trashCopy } = removeSection(values, flowRef);
    if (trashCopy) void store.trash(`flows/${id}.yaml`, [flow]);
    store.apply(`删除${unit.name}`, edits);
    window.location.hash = projectHref(dir);
  };

  return (
    <div className="px-4 py-3 pb-6">
      <PanelHead title={place ? `${ordinal(terms.section, place.sectionIndex)}（${terms.section}）` : unit.name}>
        <span className="font-mono text-xs text-muted-foreground">{flowRef.path}</span>
      </PanelHead>
      <IssueList dir={dir} issues={found} />
      <Field label="标题">
        <Input
          value={asText(flow.title)}
          placeholder="还没有标题：起一个中文名，列表、章节地图和试玩里都显示它"
          onChange={(e) => set('title', e.target.value || undefined)}
        />
      </Field>
      {chapterList.length > 0 && (
        <Field label={`所属${terms.chapter}`}>
          <Choice
            value={place?.chapter.id ?? ''}
            options={chapterList.map((c, i) => ({ value: c.id, label: `${ordinal(terms.chapter, i)} ${c.title}` }))}
            empty={`未分${terms.chapter}`}
            onChange={(v) =>
              store.apply(
                `换${terms.chapter}`,
                chapterEdit(store.values(), (m) => placeSection(m, id, v || null)),
              )
            }
          />
        </Field>
      )}
      <Field label={`标识（不能改：其他${unit.name}的跳转与调用靠它）`}>
        <Input className="font-mono" value={id} readOnly disabled />
      </Field>
      <Field label="分类">
        <Input list={kindsId} value={asText(flow.kind)} onChange={(e) => set('kind', e.target.value)} />
        <datalist id={kindsId}>
          {knownKinds(values).map((k) => (
            <option key={k} value={k}>
              {kindName(k)}
            </option>
          ))}
        </datalist>
      </Field>
      <Field label="所属">
        <Choice value={asText(flow.owner)} options={owners} onChange={(v) => set('owner', v)} />
      </Field>
      <Field label="状态">
        <Choice
          value={flow.status === 'draft' ? 'draft' : 'ready'}
          options={[
            { value: 'ready', label: '可用' },
            { value: 'draft', label: '草稿（不会被播放）' },
          ]}
          onChange={(v) => set('status', v === 'draft' ? 'draft' : undefined)}
        />
      </Field>
      <Field label="开头节点">
        <Choice
          value={asText(flow.start)}
          options={nodeIds.map((n) => ({ value: n, label: n }))}
          onChange={(v) => set('start', v, '设为开头')}
        />
      </Field>
      <label className="my-3 flex items-center gap-2 text-sm">
        <Checkbox
          checked={manifest.entry === id}
          onCheckedChange={(checked) =>
            store.apply('设为开局', { 'project.yaml': setIn(manifest, ['entry'], checked ? id : undefined) })
          }
        />
        开局时播放{unit.self}
      </label>
      <a href={playHref(dir, id)}>
        <Button variant="outline" size="sm">
          <Play />从{unit.self}开始试玩
        </Button>
      </a>
      <p className="mt-2 text-xs text-muted-foreground">
        点画布上的节点编辑节点；什么都不选时这里显示{unit.self}本身。
      </p>
      {defs.map((d) => (
        <FlowModuleSection key={d.id} def={d} flowRef={flowRef} />
      ))}
      <Separator className="my-4" />
      <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
        <Trash2 />
        删除{unit.self}
      </Button>
      <Confirm
        open={confirming}
        title={`删除${unit.name}"${flowLabel(flow, id)}"？`}
        description="文件会移到工程里的 .trash 文件夹，也可以撤销。"
        action="删除"
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}

export function Inspector({ flowRef, selection, actions }: Props) {
  const { nodeEditors } = useProject();
  const nodes = nodesOf(flowRef.flow);
  const one = selection.length === 1 ? selection[0] : undefined;
  const node = one ? nodes[one] : undefined;
  return (
    <aside className="overflow-y-auto border-l border-border bg-background">
      {one && node ? (
        <NodePanel
          key={one}
          flowRef={flowRef}
          nodeId={one}
          node={node}
          editor={nodeEditors.get(asText(node.type))}
          actions={actions}
        />
      ) : selection.length > 1 ? (
        <div className="px-4 py-3">
          <PanelHead title={`选中了 ${selection.length} 个节点`} />
          <p className="mb-4 text-xs text-muted-foreground">可以拖动、复制（Ctrl+C）、粘贴（Ctrl+V）或一起删除。</p>
          <Button variant="destructive" size="sm" onClick={() => actions.remove(selection, [])}>
            <Trash2 />
            删除选中的节点
          </Button>
        </div>
      ) : (
        <FlowPanel flowRef={flowRef} />
      )}
    </aside>
  );
}
