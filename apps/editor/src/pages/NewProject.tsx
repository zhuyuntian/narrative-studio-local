import { useState, type FormEvent } from 'react';
import { Button } from '@studio/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@studio/ui/components/card';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import { api } from '../api.ts';
import { SCREEN_PRESETS } from '../model/screen.ts';
import { Field } from '../ui/parts.tsx';
import { useLoad } from '../useLoad.ts';

/** 小矩形示意宽高比 */
function ScreenShape({ width, height }: { width: number; height: number }) {
  const scale = 18 / Math.max(width, height);
  return (
    <span
      className="inline-block rounded-[2px] border border-current opacity-70"
      style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}
    />
  );
}

export function NewProject({ onCancel, onCreated }: { onCancel: () => void; onCreated: (dir: string) => void }) {
  const templates = useLoad(api.templates);
  const [template, setTemplate] = useState('drama');
  const [name, setName] = useState('');
  const [dir, setDir] = useState('');
  /** 选了第几个常用尺寸；-1 为自定义 */
  const [preset, setPreset] = useState(0);
  const [custom, setCustom] = useState({ w: '1280', h: '720' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setError('请填写工程名称');
    const p = SCREEN_PRESETS[preset];
    const screen = p
      ? { width: p.width, height: p.height }
      : { width: Math.round(Number(custom.w)), height: Math.round(Number(custom.h)) };
    if (!(screen.width > 0 && screen.height > 0)) return setError('画面尺寸要填正整数');
    setBusy(true);
    setError(null);
    try {
      onCreated((await api.create({ template, name, screen, ...(dir.trim() ? { dir } : {}) })).dir);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>新建工程</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void submit(e)}>
          {templates.error && <p className="mb-3 text-sm text-destructive">{templates.error}</p>}
          <fieldset className="mb-4">
            <legend className="mb-2 text-xs font-medium text-muted-foreground">模板</legend>
            <div role="radiogroup" className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
              {templates.data?.map((t) => (
                <label
                  key={t.id}
                  className={cn(
                    'flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-sm transition-colors hover:bg-muted/50',
                    template === t.id && 'border-primary bg-primary/5 ring-1 ring-primary',
                  )}
                >
                  <input
                    type="radio"
                    name="template"
                    value={t.id}
                    checked={template === t.id}
                    onChange={() => setTemplate(t.id)}
                    className="sr-only"
                  />
                  <strong className="font-medium">{t.name}</strong>
                  <span className="text-xs text-muted-foreground">{t.description}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid max-w-md gap-1">
            <Field label="工程名称">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="雨夜码头" autoFocus />
            </Field>
            <Field label="文件夹名（可不填，只能用小写字母、数字、下划线）">
              <Input value={dir} onChange={(e) => setDir(e.target.value)} placeholder="自动生成" />
            </Field>
          </div>
          <fieldset className="mb-4">
            <legend className="mb-2 text-xs font-medium text-muted-foreground">
              画面尺寸（决定游戏画面的宽高比，试玩窗口和预览都照它；以后可在设置里改）
            </legend>
            <div role="radiogroup" className="flex flex-wrap items-center gap-2">
              {[...SCREEN_PRESETS, null].map((p, i) => {
                const index = p ? i : -1;
                return (
                  <label
                    key={index}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/50',
                      preset === index && 'border-primary bg-primary/5 ring-1 ring-primary',
                    )}
                  >
                    <input
                      type="radio"
                      name="screen"
                      checked={preset === index}
                      onChange={() => setPreset(index)}
                      className="sr-only"
                    />
                    {p && <ScreenShape width={p.width} height={p.height} />}
                    <span>{p ? p.label : '自定义'}</span>
                    {p && (
                      <span className="font-mono text-xs text-muted-foreground">
                        {p.width}×{p.height}
                      </span>
                    )}
                  </label>
                );
              })}
              {preset === -1 && (
                <span className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    className="w-24 font-mono"
                    value={custom.w}
                    onChange={(e) => setCustom({ ...custom, w: e.target.value })}
                  />
                  <span className="text-muted-foreground">×</span>
                  <Input
                    type="number"
                    className="w-24 font-mono"
                    value={custom.h}
                    onChange={(e) => setCustom({ ...custom, h: e.target.value })}
                  />
                </span>
              )}
            </div>
          </fieldset>
          {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? '正在创建…' : '创建'}
            </Button>
            <Button type="button" variant="outline" onClick={onCancel}>
              取消
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
