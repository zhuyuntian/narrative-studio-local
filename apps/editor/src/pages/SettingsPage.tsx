/** 设置页：工程信息、全局变量、模块的启用与配置 */
import { useEffect, useState, type ReactNode } from 'react';
import { asRecord, asText, type Control, type ModuleDef } from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { Badge } from '@studio/ui/components/badge';
import { Card, CardContent } from '@studio/ui/components/card';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { useProject } from '../editor/context.ts';
import { ControlInput } from '../editor/fields/FieldEditor.tsx';
import { IssueList } from '../editor/IssueList.tsx';
import { moduleName } from '../labels.ts';
import { setIn } from '../model/paths.ts';
import {
  configPath,
  disableModule,
  enabledIds,
  enableModule,
  flowLabel,
  flowRefs,
  manifestOf,
  moduleFootprint,
} from '../model/project.ts';
import { DEFAULT_TERMS, termsOf } from '../model/chapters.ts';
import { SCREEN_PRESETS } from '../model/screen.ts';
import { Choice, Confirm, Field } from '../ui/parts.tsx';

const num: Control = { kind: 'number' };
const variablesControl: Control = {
  kind: 'record',
  keyLabel: '变量名',
  create: () => ({ min: 0, max: 100, initial: 0 }),
  value: {
    kind: 'object',
    fields: [
      { key: 'label', label: '显示名', optional: true, hint: '如"精力"；不填显示变量名', control: { kind: 'text' } },
      { key: 'min', label: '最小', control: num },
      { key: 'max', label: '最大', control: num },
      { key: 'initial', label: '初始', control: num },
    ],
  },
};

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <div className="sticky top-0 z-10 border-b bg-background py-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function ModuleCard({ def, onDisable }: { def: ModuleDef; onDisable(def: ModuleDef): void }) {
  const { store, values, issues, dir, context } = useProject();
  const enabled = enabledIds(values);
  const on = enabled.includes(def.id);
  const missing = (def.requires ?? []).filter((r) => !enabled.includes(r));
  const dependents = standardModules.filter((d) => enabled.includes(d.id) && d.requires?.includes(def.id));
  const path = configPath(values, def.id);
  const config = def.editor?.config;
  const found = issues.filter((i) => i.loc?.file === path);
  const blocked = on ? dependents.length > 0 : missing.length > 0;
  const toggle = (next: boolean) => {
    if (next) store.apply(`启用${moduleName(def.id)}`, enableModule(values, def, context('')));
    else onDisable(def);
  };

  return (
    <Card size="sm" className="mb-3">
      <CardContent>
        <label className="flex items-start gap-3">
          <Checkbox className="mt-0.5" checked={on} disabled={blocked} onCheckedChange={(v) => toggle(v)} />
          <span className="flex flex-col gap-0.5">
            <span className="flex items-center gap-2 text-sm font-medium">
              {def.editor?.label ?? moduleName(def.id)}
              <span className="font-mono text-xs font-normal text-muted-foreground">{def.id}</span>
              {(def.requires ?? []).map((r) => (
                <Badge key={r} variant="outline">
                  需要 {moduleName(r)}
                </Badge>
              ))}
            </span>
            {def.editor?.description && <span className="text-xs text-muted-foreground">{def.editor.description}</span>}
            {blocked && (
              <span className="text-xs text-amber-700 dark:text-amber-400">
                {on
                  ? `${dependents.map((d) => moduleName(d.id)).join('、')}依赖它，先停用那些才能停用它`
                  : `先启用${missing.map(moduleName).join('、')}`}
              </span>
            )}
          </span>
        </label>
        {on && config && (
          <div className="mt-4 border-t pt-4">
            <div className="mb-2 flex items-baseline gap-2">
              <h3 className="text-sm font-semibold">{config.label}</h3>
              <span className="font-mono text-xs text-muted-foreground">{path}</span>
            </div>
            {config.description && <p className="mb-2 text-xs text-muted-foreground">{config.description}</p>}
            <IssueList dir={dir} issues={found} />
            <ControlInput
              control={config.control}
              value={values[path]}
              flowId=""
              onChange={(v) => store.apply(`修改${config.label}`, { [path]: v }, path)}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** 画面尺寸：决定客户端宽高比，试玩窗口照它 */
function ScreenField({
  value,
  onChange,
}: {
  value: unknown;
  onChange(v: { width: number; height: number } | undefined): void;
}) {
  const r = asRecord(value);
  const width = typeof r.width === 'number' ? r.width : undefined;
  const height = typeof r.height === 'number' ? r.height : undefined;
  const [draft, setDraft] = useState({ w: String(width ?? ''), h: String(height ?? '') });
  useEffect(() => setDraft({ w: String(width ?? ''), h: String(height ?? '') }), [width, height]);
  const update = (w: number | undefined, h: number | undefined) =>
    onChange(w && h ? { width: w, height: h } : undefined);
  /** 两格都清空 = 不设；只填一格时另一格用默认值 */
  const commit = () => {
    const num = (text: string) => {
      const n = Math.round(Number(text));
      return text.trim() && n > 0 ? n : undefined;
    };
    const w = num(draft.w);
    const h = num(draft.h);
    if (w === width && h === height) return;
    if (!w && !h) update(undefined, undefined);
    else update(w ?? 1280, h ?? 720);
  };
  const box = (key: 'w' | 'h', placeholder: string) => (
    <Input
      type="number"
      className="w-28 font-mono"
      placeholder={placeholder}
      value={draft[key]}
      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
  return (
    <Field label="画面尺寸（像素）" hint="决定客户端宽高比，试玩窗口照它；不填按 1280×720 横屏">
      <div className="flex items-center gap-1.5">
        {box('w', '1280')}
        <span className="text-muted-foreground">×</span>
        {box('h', '720')}
        <Choice
          value=""
          empty="常用尺寸…"
          options={SCREEN_PRESETS.map((p) => ({
            value: `${p.width}x${p.height}`,
            label: `${p.label}（${p.width}×${p.height}）`,
          }))}
          onChange={(v) => {
            const p = SCREEN_PRESETS.find((x) => `${x.width}x${x.height}` === v);
            if (p) update(p.width, p.height);
          }}
        />
      </div>
    </Field>
  );
}

const TERM_PRESETS = [
  { chapter: '章', section: '节' },
  { chapter: '集', section: '场' },
  { chapter: '卷', section: '章' },
  { chapter: '幕', section: '场' },
];

/** 两层的叫法（决策 #36）：章 / 节、集 / 场……；是默认的"章 / 节"时不写进文件 */
function TermsField({ value, onChange }: { value: { chapter: string; section: string }; onChange(v: unknown): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value.chapter, value.section]);
  const save = (next: { chapter: string; section: string }) => {
    const t = {
      chapter: next.chapter.trim() || DEFAULT_TERMS.chapter,
      section: next.section.trim() || DEFAULT_TERMS.section,
    };
    setDraft(t);
    if (t.chapter === value.chapter && t.section === value.section) return;
    onChange(t.chapter === DEFAULT_TERMS.chapter && t.section === DEFAULT_TERMS.section ? undefined : t);
  };
  const box = (key: 'chapter' | 'section') => (
    <Input
      className="w-20"
      value={draft[key]}
      placeholder={DEFAULT_TERMS[key]}
      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      onBlur={() => save(draft)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
  return (
    <Field label="章节的叫法" hint="大的一层 / 小的一层，界面和编号都跟着变，如“第一集 · 第二场”">
      <div className="flex items-center gap-1.5">
        {box('chapter')}
        <span className="text-muted-foreground">/</span>
        {box('section')}
        <Choice
          value=""
          empty="常用叫法…"
          options={TERM_PRESETS.map((p) => ({
            value: `${p.chapter}/${p.section}`,
            label: `${p.chapter} / ${p.section}`,
          }))}
          onChange={(v) => {
            const p = TERM_PRESETS.find((x) => `${x.chapter}/${x.section}` === v);
            if (p) save(p);
          }}
        />
      </div>
    </Field>
  );
}

export function SettingsPage() {
  const { store, values, issues, dir } = useProject();
  const [disabling, setDisabling] = useState<ModuleDef | null>(null);
  const manifest = manifestOf(values);
  const set = (key: string, v: unknown, label = '修改工程信息') =>
    store.apply(label, { 'project.yaml': setIn(manifest, [key], v) }, `project.yaml/${key}`);
  const flows = flowRefs(values).filter((f) => f.id);
  const found = issues.filter((i) => i.loc?.file === 'project.yaml');
  const footprint = disabling ? moduleFootprint(values, disabling.id) : null;
  const others = enabledIds(values).filter((id) => !standardModules.some((d) => d.id === id));

  return (
    <div className="mx-auto flex h-full min-h-0 max-w-3xl flex-col px-6 pt-6">
      <h1 className="shrink-0 border-b pb-4 text-xl font-semibold">设置</h1>
      <div className="min-h-0 flex-1 overflow-y-auto p-px pb-6">
        <IssueList dir={dir} issues={found} />

        <Section title="工程">
          <div className="grid grid-cols-2 gap-x-4">
            <Field label="名称">
              <Input value={asText(manifest.name)} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label="标识（不能改：存档靠它区分游戏）">
              <Input className="font-mono" value={asText(manifest.id)} readOnly disabled />
            </Field>
            <Field label="内容版本" hint="写进存档；改了剧情结构时加一">
              <Input value={asText(manifest.version)} onChange={(e) => set('version', e.target.value)} />
            </Field>
            <Field label="开局剧情图" hint="由日历等模块驱动的工程可以不设">
              <Choice
                value={asText(manifest.entry)}
                empty="（不设）"
                options={flows.map((f) => ({ value: f.id, label: flowLabel(f.flow, f.id) }))}
                onChange={(v) => set('entry', v || undefined, '设为开局')}
              />
            </Field>
            <ScreenField value={manifest.screen} onChange={(v) => set('screen', v, '修改画面尺寸')} />
            <TermsField value={termsOf(values)} onChange={(v) => set('terms', v, '修改章节的叫法')} />
            <Field label="限时选择的默认秒数" hint="选项节点打开限时并选“用工程默认秒数”时用；不会让选项自动限时">
              <Input
                type="number"
                min={1}
                className="w-28 font-mono"
                placeholder="8"
                value={typeof manifest.choiceSeconds === 'number' ? manifest.choiceSeconds : ''}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  set('choiceSeconds', e.target.value === '' || !(n > 0) ? undefined : n, '修改限时选择的默认秒数');
                }}
              />
            </Field>
          </div>
        </Section>

        <Section
          title="全局变量"
          description="不属于任何角色的数值，变量名形如 player.energy；条件和效果里直接写变量名。"
        >
          <ControlInput
            control={variablesControl}
            value={manifest.variables}
            flowId=""
            optional
            onChange={(v) => set('variables', v, '修改全局变量')}
          />
        </Section>

        <Section
          title="开关名称"
          description="唯一标识用于条件和效果；显示名称可自由修改。角色专属开关的标识写成“角色标识.开关标识”，如 lin.helped。"
        >
          <ControlInput
            control={{
              kind: 'record',
              keyLabel: '开关唯一标识',
              value: { kind: 'text', placeholder: '可修改的显示名称' },
              create: () => '',
            }}
            value={manifest.flagNames}
            flowId=""
            optional
            onChange={(v) => set('flagNames', v, '修改开关名称')}
          />
        </Section>
        <Section title="剧情分类名称" description="为各类剧情设置名称；修改名称不会改变剧情的分类标识。">
          <ControlInput
            control={{
              kind: 'record',
              keyLabel: '分类唯一标识',
              value: { kind: 'text', placeholder: '可修改的显示名称' },
              create: () => '',
              keys: () => [...new Set(flows.map((flow) => asText(flow.flow.kind)).filter(Boolean))],
            }}
            value={manifest.kindNames}
            flowId=""
            optional
            onChange={(v) => set('kindNames', v, '修改剧情分类名称')}
          />
        </Section>

        <Section title="玩法模块" description="勾选启用。启用时会写一份初始配置，可以在下面直接改。">
          {standardModules.map((d) => (
            <ModuleCard key={d.id} def={d} onDisable={setDisabling} />
          ))}
          {others.length > 0 && (
            <p className="text-xs text-destructive">工程还启用了框架不认识的模块：{others.join('、')}。</p>
          )}
        </Section>
      </div>
      <Confirm
        open={!!disabling}
        title={`停用${disabling ? moduleName(disabling.id) : ''}？`}
        description={
          footprint && (
            <>
              停用后会一并删除：
              {footprint.config && '模块配置（移到 .trash 文件夹）'}
              {footprint.characters.length > 0 &&
                `；${footprint.characters.length} 个角色上的数据（${footprint.characters.join('、')}）`}
              {footprint.flows.length > 0 &&
                `；${footprint.flows.length} 张剧情图上的数据（${footprint.flows.join('、')}）`}
              {!footprint.config && !footprint.characters.length && !footprint.flows.length && '（没有相关数据）'}
              。剧情里用到这个模块的节点和效果需要自己改。可以撤销。
            </>
          )
        }
        action="停用"
        onConfirm={() =>
          disabling && store.apply(`停用${moduleName(disabling.id)}`, disableModule(values, disabling.id))
        }
        onClose={() => setDisabling(null)}
      />
    </div>
  );
}
