/** 角色页：左边角色列表与新建，右边是选中角色的档案、立绘和各模块挂在角色上的数据 */
import { useEffect, useState } from 'react';
import { Plus, Trash2, UserRound } from 'lucide-react';
import { asRecord, asText, type CharacterRole, type Control, type ModuleDef } from '@studio/kernel';
import { Button } from '@studio/ui/components/button';
import { Input } from '@studio/ui/components/input';
import { Separator } from '@studio/ui/components/separator';
import { Textarea } from '@studio/ui/components/textarea';
import { cn } from '@studio/ui/lib/utils';
import { useProject } from '../editor/context.ts';
import { tidyPortraits } from '../model/script.ts';
import {
  CHARACTER_ROLE_OPTIONS,
  characterRole,
  characterRoleLabel,
  characterWeight,
  sortCharacters,
} from '../model/character-order.ts';
import { ControlInput } from '../editor/fields/FieldEditor.tsx';
import { IssueList } from '../editor/IssueList.tsx';
import { setIn } from '../model/paths.ts';
import {
  characterIdProblem,
  type CharacterRef,
  characterRefs,
  createCharacter,
  flowLabel,
  flowRefs,
  type Raw,
} from '../model/project.ts';
import { charactersHref } from '../route.ts';
import { Choice, Confirm, Field } from '../ui/parts.tsx';

function CharacterOrderFields({
  role,
  weight,
  onRole,
  onWeight,
}: {
  role: CharacterRole | null;
  weight: number;
  onRole(role: CharacterRole | undefined): void;
  onWeight(weight: number): void;
}) {
  const [draft, setDraft] = useState(String(weight));
  useEffect(() => setDraft(String(weight)), [weight]);
  const commit = () => {
    const next = draft.trim() === '' ? 0 : Number(draft);
    if (!Number.isInteger(next) || next < 0) {
      setDraft(String(weight));
      return;
    }
    setDraft(String(next));
    if (next !== weight) onWeight(next);
  };
  return (
    <div className="grid grid-cols-2 gap-x-4">
      <Field label="角色分类">
        <Choice
          value={role ?? ''}
          empty="未分类"
          options={CHARACTER_ROLE_OPTIONS}
          onChange={(value) => onRole(CHARACTER_ROLE_OPTIONS.find((option) => option.value === value)?.value)}
        />
      </Field>
      <Field label="排序权重">
        <Input
          type="number"
          min={0}
          step={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
      </Field>
      <p className="col-span-2 mb-3 text-xs leading-relaxed text-muted-foreground">
        主角 → 配角 → 群演 → 未分类；同类中权重越大越靠前，只影响编辑器展示。
      </p>
    </div>
  );
}

const portrait: Control = { kind: 'asset', types: ['portrait'] };
const portraitsControl: Control = {
  kind: 'object',
  fields: [
    { key: 'default', label: '默认立绘', control: portrait, hint: '没有对应服装或表情时用它' },
    {
      key: 'outfitNames',
      label: '服装名称',
      optional: true,
      hint: '标识如 casual，显示名称如“便装”；改名称不改服装标识。',
      control: { kind: 'record', keyLabel: '服装标识', value: { kind: 'text' }, create: () => '' },
    },
    {
      key: 'faceNames',
      label: '表情名称',
      optional: true,
      hint: '标识如 smile，显示名称如“微笑”；改名称不改表情标识。',
      control: { kind: 'record', keyLabel: '表情标识', value: { kind: 'text' }, create: () => '' },
    },
    {
      key: 'map',
      label: '按服装和表情',
      hint: '先加服装（如 casual），再在每套服装下加表情（如 smile）',
      control: {
        kind: 'record',
        keyLabel: '服装',
        create: () => ({}),
        value: { kind: 'record', keyLabel: '表情', create: () => '', value: portrait },
      },
    },
  ],
};

function NewCharacter({ onDone }: { onDone(): void }) {
  const { store, values, defs, dir, context } = useProject();
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<CharacterRole>();
  const [weight, setWeight] = useState(0);
  const problem = id ? characterIdProblem(values, id) : null;
  const ok = id !== '' && !problem && name.trim() !== '';
  const create = () => {
    if (!ok) return;
    store.apply(
      '新建角色',
      createCharacter(values, defs, context(''), id, name.trim(), {
        ...(role ? { role } : {}),
        ...(weight ? { sortWeight: weight } : {}),
      }),
    );
    window.location.hash = charactersHref(dir, id);
    onDone();
  };
  return (
    <form
      className="mt-2 rounded-lg border bg-background p-3"
      onSubmit={(e) => {
        e.preventDefault();
        create();
      }}
    >
      <Field label="名字">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <CharacterOrderFields role={role ?? null} weight={weight} onRole={setRole} onWeight={setWeight} />
      <Field label="标识（建好后不能改）" error={problem}>
        <Input
          className="font-mono"
          value={id}
          aria-invalid={!!problem}
          onChange={(e) => setId(e.target.value.trim())}
          placeholder="如 lin"
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ok}>
          创建
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          取消
        </Button>
      </div>
    </form>
  );
}

/** 一个模块挂在角色上的数据 */
function ModuleSection({ def, character }: { def: ModuleDef; character: CharacterRef }) {
  const { store, context } = useProject();
  const editor = def.editor?.character;
  if (!editor) return null;
  const ext = asRecord(character.value.ext);
  const value = ext[def.id];
  const write = (v: unknown, label = `修改角色${editor.label}`) =>
    store.apply(
      label,
      { [character.path]: setIn(character.value, ['ext', def.id], v) },
      `${character.path}/ext/${def.id}`,
    );
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-base font-semibold">{editor.label}</h2>
        <span className="text-xs text-muted-foreground">{def.editor?.label ?? def.id}</span>
        <span className="flex-1" />
        {value !== undefined && (
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => write(undefined, `移除角色${editor.label}`)}
          >
            移除
          </Button>
        )}
      </div>
      {editor.description && <p className="mb-2 text-xs text-muted-foreground">{editor.description}</p>}
      {value === undefined ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => write(editor.create(context('')), `加上角色${editor.label}`)}
        >
          <Plus />
          加上{editor.label}
        </Button>
      ) : (
        <ControlInput control={editor.control} value={value} flowId="" onChange={(v) => write(v)} />
      )}
    </section>
  );
}

function CharacterDetail({ character }: { character: CharacterRef }) {
  const { store, values, defs, issues, dir } = useProject();
  const [confirming, setConfirming] = useState(false);
  const c = character.value;
  const set = (key: string, v: unknown, label = '修改角色') =>
    store.apply(label, { [character.path]: setIn(c, [key], v) as Raw }, `${character.path}/${key}`);
  const found = issues.filter((i) => i.loc?.file === character.path);
  const owned = flowRefs(values).filter((f) => f.flow.owner === character.id);

  const remove = () => {
    store.apply('删除角色', { [character.path]: undefined });
    window.location.hash = charactersHref(dir);
  };

  return (
    <div className="mx-auto max-w-3xl px-6 py-6">
      <div className="sticky top-0 z-20 -mx-6 -mt-6 mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b bg-background px-6 py-4">
        <h1 className="text-xl font-semibold">{asText(c.name) || character.id || '（未命名）'}</h1>
        <span className="font-mono text-xs text-muted-foreground">{character.path}</span>
      </div>
      <IssueList dir={dir} issues={found} />
      <div className="mt-4 grid grid-cols-2 gap-x-4">
        <Field label="名字">
          <Input value={asText(c.name)} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="标识（不能改：剧情里靠它指代这个角色）">
          <Input className="font-mono" value={character.id} readOnly disabled />
        </Field>
      </div>
      <CharacterOrderFields
        role={characterRole(c)}
        weight={characterWeight(c)}
        onRole={(role) => set('role', role, '修改角色分类')}
        onWeight={(weight) => set('sortWeight', weight || undefined, '修改角色排序权重')}
      />
      <Field label="简介" hint="给写作者看的人物设定，不进游戏画面">
        <Textarea value={asText(c.profile)} rows={4} onChange={(e) => set('profile', e.target.value || undefined)} />
      </Field>

      <section className="mt-6">
        <h2 className="mb-2 text-base font-semibold">立绘</h2>
        <ControlInput
          control={portraitsControl}
          value={c.portraits}
          flowId=""
          optional
          onChange={(v) => set('portraits', tidyPortraits(v), '修改立绘')}
        />
      </section>

      {defs.map((d) => (
        <ModuleSection key={d.id} def={d} character={character} />
      ))}

      <Separator className="my-6" />
      {owned.length > 0 && (
        <p className="mb-3 text-xs text-muted-foreground">
          属于这个角色的剧情图：{owned.map((f) => flowLabel(f.flow, f.id)).join('、')}
          。删除角色不会删除它们，检查会提示所属角色不存在。
        </p>
      )}
      <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
        <Trash2 />
        删除这个角色
      </Button>
      <Confirm
        open={confirming}
        title={`删除角色"${asText(c.name) || character.id}"？`}
        description="角色文件会移到工程里的 .trash 文件夹，也可以撤销。剧情里提到这个角色的地方需要自己改。"
        action="删除"
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}

export function CharactersPage({ characterId }: { characterId: string | undefined }) {
  const { values, dir, issues } = useProject();
  const [creating, setCreating] = useState(false);
  const list = sortCharacters(characterRefs(values));
  // 根地址默认打开的角色在重新排序后仍保持选中，避免编辑时跳到别的人。
  const [initialId] = useState(() => list[0]?.id);
  const current = characterId
    ? list.find((c) => c.id === characterId)
    : (list.find((c) => c.id === initialId) ?? list[0]);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[240px_minmax(0,1fr)]">
      <aside className="overflow-y-auto border-r border-sidebar-border bg-sidebar px-3 py-3 text-sidebar-foreground">
        <div className="sticky top-0 z-20 -mx-3 -mt-3 mb-2 flex items-center justify-between border-b border-sidebar-border bg-sidebar px-4 py-3">
          <h3 className="text-xs font-semibold tracking-wide text-sidebar-foreground/70">角色（{list.length}）</h3>
          {!creating && (
            <Button variant="ghost" size="icon-xs" title="新建角色" onClick={() => setCreating(true)}>
              <Plus />
            </Button>
          )}
        </div>
        {creating && <NewCharacter onDone={() => setCreating(false)} />}
        <nav className="mt-2 flex flex-col gap-0.5">
          {list.map((c) => {
            const errors = issues.filter((i) => i.loc?.file === c.path && i.severity === 'error').length;
            return (
              <a
                key={c.path}
                href={charactersHref(dir, c.id)}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm no-underline transition-colors',
                  c === current
                    ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                    : 'text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                )}
              >
                <UserRound className="size-3.5 shrink-0 opacity-60" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate">{asText(c.value.name) || c.id || c.path}</span>
                  <span className="truncate text-[10px] font-normal text-muted-foreground">
                    {characterRoleLabel(c.value)} · 权重 {characterWeight(c.value)}
                  </span>
                </span>
                {errors > 0 && (
                  <span className="ms-auto size-1.5 shrink-0 rounded-full bg-destructive" title={`${errors} 个错误`} />
                )}
              </a>
            );
          })}
        </nav>
        {!list.length && !creating && <p className="mt-2 px-1 text-xs text-muted-foreground">还没有角色。</p>}
      </aside>
      <main className="overflow-y-auto">
        {current ? (
          <CharacterDetail key={current.path} character={current} />
        ) : characterId ? (
          <p className="px-6 py-6 text-sm text-destructive">没有找到角色 {characterId}（可能已被删除）。</p>
        ) : (
          <p className="px-6 py-6 text-sm text-muted-foreground">点左上角的 + 新建第一个角色。</p>
        )}
      </main>
    </div>
  );
}
