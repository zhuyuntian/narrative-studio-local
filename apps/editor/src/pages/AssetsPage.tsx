/**
 * 素材页：素材清单（assets.yaml）与 media/ 下的文件。
 * 导入是把文件复制进 media/ 并登记；可以预览、看被谁引用、标占位 / 初稿 / 成品。删除的文件移进 .trash/。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileWarning, Music, PackageCheck, Trash2, Upload } from 'lucide-react';
import { asRecord, asText, ID_PATTERN, type Control } from '@studio/kernel';
import type { MediaFile } from '@studio/server/contract';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@studio/ui/components/table';
import { cn } from '@studio/ui/lib/utils';
import { api, mediaFileUrl } from '../api.ts';
import { useProject } from '../editor/context.ts';
import { ControlInput } from '../editor/fields/FieldEditor.tsx';
import { IssueList } from '../editor/IssueList.tsx';
import {
  applyReturned,
  ASSET_TYPE_LABELS,
  ASSETS_DOC,
  assetRefs,
  assetLabel,
  assetUsage,
  formatSize,
  mediaKind,
  mediaPathFor,
  matchReturned,
  needCsv,
  needJson,
  needRows,
  registerFiles,
  removeAsset,
  STATUS_LABELS,
  unusedPlaceholders,
  typeFits,
  updateAsset,
  type AssetRef,
  type Returned,
  type Usage,
} from '../model/assets.ts';
import { ConflictError } from '../model/store.ts';
import type { Raw } from '../model/project.ts';
import { charactersHref, flowHref } from '../route.ts';
import { Choice, Confirm, Field } from '../ui/parts.tsx';

const ACCEPT = '.mp4,.webm,.jpg,.jpeg,.png,.webp,.mp3,.m4a,.wav,.ogg';
/** 状态筛选里的"没用到的占位" */
const UNUSED = 'unused';

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

/** 预览：小图用于列表，大图带播放控件 */
function Preview({ dir, path, exists, large }: { dir: string; path: string; exists: boolean; large?: boolean }) {
  const kind = mediaKind(path);
  const box = large ? 'max-h-64 w-full rounded-lg' : 'h-9 w-14 rounded';
  if (!exists)
    return (
      <span
        className={cn(box, 'flex items-center justify-center bg-muted text-muted-foreground', large && 'h-32')}
        title="文件不存在"
      >
        <FileWarning className="size-4" />
      </span>
    );
  const src = mediaFileUrl(dir, path);
  if (kind === 'image') return <img src={src} alt="" className={cn(box, 'bg-muted object-contain')} loading="lazy" />;
  if (kind === 'video')
    return large ? (
      <video src={src} controls preload="metadata" className={cn(box, 'bg-black')} />
    ) : (
      <video src={src} muted preload="metadata" className={cn(box, 'bg-black object-cover')} />
    );
  return large ? (
    <audio src={src} controls preload="metadata" className="w-full" />
  ) : (
    <span className={cn(box, 'flex items-center justify-center bg-muted text-muted-foreground')}>
      <Music className="size-4" />
    </span>
  );
}

function UsageList({ usage, dir }: { usage: Usage[]; dir: string }) {
  if (!usage.length) return <p className="text-xs text-muted-foreground">没有被引用。</p>;
  return (
    <ul className="flex flex-col gap-0.5 text-sm">
      {usage.map((u) => (
        <li key={u.label}>
          <a
            className="text-primary hover:underline"
            href={u.flowId ? flowHref(dir, u.flowId, u.nodeId) : charactersHref(dir, u.characterId)}
          >
            {u.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** 素材 id：没被引用时可以改，失去焦点时生效 */
function AssetIdInput({
  asset,
  taken,
  locked,
  onRename,
}: {
  asset: AssetRef;
  taken: string[];
  locked: boolean;
  onRename(id: string): void;
}) {
  const [draft, setDraft] = useState(asset.id);
  useEffect(() => setDraft(asset.id), [asset.id]);
  const problem =
    draft === asset.id
      ? null
      : !ID_PATTERN.test(draft)
        ? '只能用小写字母、数字、下划线'
        : taken.includes(draft)
          ? '已经有这个素材'
          : null;
  return (
    <Field label={locked ? '标识（已被引用，不能改）' : '标识'} error={problem}>
      <Input
        className="font-mono"
        value={draft}
        disabled={locked}
        aria-invalid={!!problem}
        onChange={(e) => setDraft(e.target.value.trim())}
        onBlur={() => (problem || draft === asset.id ? setDraft(asset.id) : onRename(draft))}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </Field>
  );
}

function AssetDetail({
  asset,
  media,
  usage,
  onUpload,
  onDelete,
  onRenamed,
}: {
  asset: AssetRef;
  media: MediaFile[];
  usage: Usage[];
  onUpload(files: File[], forAsset: AssetRef): void;
  onDelete(asset: AssetRef): void;
  onRenamed(id: string): void;
}) {
  const { store, values, issues, dir } = useProject();
  const input = useRef<HTMLInputElement>(null);
  const a = asset.value;
  const file = asText(a.file);
  const exists = media.some((m) => m.path === file);
  const write = (next: unknown, label = '修改素材') =>
    store.apply(label, updateAsset(values, asset.index, next as Raw), `${ASSETS_DOC}/${asset.index}`);
  const control: Control = useMemo(
    () => ({
      kind: 'object',
      fields: [
        {
          key: 'name',
          label: '名称',
          control: { kind: 'text' },
          hint: '可随时修改；剧情引用仍使用唯一标识，文件路径单独设置。',
        },
        { key: 'type', label: '类型', control: { kind: 'select', options: () => options(ASSET_TYPE_LABELS) } },
        { key: 'file', label: '文件', control: { kind: 'text', suggest: () => media.map((m) => m.path) } },
        { key: 'status', label: '状态', control: { kind: 'select', options: () => options(STATUS_LABELS) } },
        { key: 'character', label: '角色', optional: true, control: { kind: 'character' } },
        { key: 'outfit', label: '服装', optional: true, control: { kind: 'text' } },
        { key: 'location', label: '地点', optional: true, control: { kind: 'text' } },
        {
          key: 'batch',
          label: '批次',
          optional: true,
          control: { kind: 'text' },
          hint: '同一批制作的素材，方便分批交付',
        },
        {
          key: 'description',
          label: '内容描述',
          optional: true,
          control: { kind: 'text', multiline: true },
          hint: '画面或声音的内容，进素材需求清单',
        },
        { key: 'note', label: '备注', optional: true, control: { kind: 'text', multiline: true } },
      ],
    }),
    [media],
  );
  const found = issues.filter(
    (i) => i.message.includes(`素材 ${asset.id} `) || (i.loc?.file === ASSETS_DOC && i.where.includes(asset.id)),
  );

  return (
    <div className="px-4 py-3 pb-6">
      <div className="sticky top-0 z-20 -mx-4 -mt-3 mb-3 flex flex-wrap items-baseline gap-2 border-b bg-background px-4 py-3">
        <h2 className="text-sm font-semibold">{assetLabel(a) || '素材'}</h2>
        <span className="font-mono text-xs text-muted-foreground">{asset.id}</span>
      </div>
      <Preview dir={dir} path={file} exists={exists} large />
      {!exists && file && (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{file} 还不存在，导入文件后才能播放。</p>
      )}
      {exists && !typeFits(asText(a.type), file) && (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">文件格式和素材类型对不上。</p>
      )}
      <div className="mt-2 mb-4 flex gap-2">
        <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
          <Upload />
          {exists ? '换文件' : '导入文件'}
        </Button>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) onUpload(files.slice(0, 1), asset);
          }}
        />
      </div>
      <IssueList dir={dir} issues={found} />
      <AssetIdInput
        asset={asset}
        locked={usage.length > 0}
        taken={assetRefs(values).map((x) => x.id)}
        onRename={(id) => {
          write({ ...a, id }, '改素材标识');
          onRenamed(id);
        }}
      />
      <ControlInput control={control} value={a} flowId="" onChange={(v) => write(v)} />
      <h3 className="mt-2 mb-1 text-xs font-medium text-muted-foreground">被引用（{usage.length}）</h3>
      <UsageList usage={usage} dir={dir} />
      <Button variant="destructive" size="sm" className="mt-6" onClick={() => onDelete(asset)}>
        <Trash2 />
        删除这个素材
      </Button>
    </div>
  );
}

/** 上传完做什么：登记新文件、给某个素材换文件、按编号导回 */
type Target = { kind: 'register' } | { kind: 'asset'; asset: AssetRef } | { kind: 'returned'; map: Returned[] };

interface Pending {
  /** 同名文件已存在、等确认覆盖的上传 */
  conflicts: { file: File; path: string }[];
  target: Target;
}

/** 让浏览器下载一段文字 */
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AssetsPage() {
  const { store, values, dir } = useProject();
  const [media, setMedia] = useState<MediaFile[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState({ type: '', status: '', text: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error?: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [deleting, setDeleting] = useState<{ asset: AssetRef; withFile: boolean } | null>(null);
  const [deletingFile, setDeletingFile] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const returner = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => setMedia(await api.media(dir)), [dir]);
  useEffect(() => {
    refresh().catch((e: Error) => setMessage({ error: true, text: e.message }));
  }, [refresh]);

  const assets = assetRefs(values);
  const usage = useMemo(() => assetUsage(values), [values]);
  const files = media ?? [];
  const has = (path: string) => files.some((m) => m.path === path);
  const registered = new Set(assets.map((a) => asText(a.value.file)));
  const loose = files.filter((m) => !registered.has(m.path));
  const text = filter.text.trim().toLowerCase();
  const unused = new Set(unusedPlaceholders(values, usage));
  const shown = assets.filter(
    (a) =>
      (!filter.type || a.value.type === filter.type) &&
      (!filter.status ||
        (filter.status === UNUSED ? unused.has(a.id) : (asText(a.value.status) || 'placeholder') === filter.status)) &&
      (!text ||
        [a.id, assetLabel(a.value), asText(a.value.file), asText(a.value.description)].some((s) =>
          s.toLowerCase().includes(text),
        )),
  );
  const current = assets.find((a) => a.id === selected) ?? null;
  const counts = Object.keys(STATUS_LABELS).map(
    (s) => [s, assets.filter((a) => (asText(a.value.status) || 'placeholder') === s).length] as const,
  );

  /** 上传后：给某个素材换文件，或把新文件登记进清单 */
  const afterUpload = (paths: string[], target: Target) => {
    if (!paths.length) return;
    const latest = store.values();
    if (target.kind === 'asset') {
      const fresh = assetRefs(latest).find((a) => a.id === target.asset.id);
      if (fresh && paths[0])
        store.apply('换素材文件', updateAsset(latest, fresh.index, { ...fresh.value, file: paths[0] }));
    } else if (target.kind === 'returned') {
      const edits = applyReturned(
        latest,
        target.map.filter((m) => paths.includes(m.path)),
      );
      if (Object.keys(edits).length) store.apply('导回做好的素材', edits);
    } else {
      const edits = registerFiles(latest, paths);
      if (Object.keys(edits).length) store.apply('导入素材', edits);
    }
  };

  const upload = async (list: { file: File; path: string }[], force: boolean, target: Target, notes: string[] = []) => {
    setBusy(true);
    setMessage(null);
    const done: string[] = [];
    const conflicts: Pending['conflicts'] = [];
    const errors: string[] = [...notes];
    for (const item of list) {
      try {
        await api.uploadMedia(dir, item.path, item.file, force);
        done.push(item.path);
      } catch (e) {
        if (e instanceof ConflictError) conflicts.push(item);
        else errors.push(`${item.file.name}：${(e as Error).message}`);
      }
    }
    await refresh().catch(() => undefined);
    afterUpload(done, target);
    setBusy(false);
    if (conflicts.length) setPending({ conflicts, target });
    const imported = done.length ? `已导入 ${done.length} 个文件。` : '';
    if (errors.length) setMessage({ error: true, text: `${imported}${errors.join('；')}` });
    else if (imported) setMessage({ text: imported });
  };

  const choose = (chosen: File[], forAsset?: AssetRef) => {
    const bad = chosen.filter((f) => !mediaPathFor(f.name) || !mediaKind(f.name));
    const ok = chosen.flatMap((file) => {
      const path = mediaPathFor(file.name);
      return path && mediaKind(file.name) ? [{ file, path }] : [];
    });
    const notes = bad.length
      ? [
          `不支持的文件：${bad.map((f) => f.name).join('、')}（支持 ${ACCEPT.replaceAll('.', '').replaceAll(',', '、')}）`,
        ]
      : [];
    if (ok.length) void upload(ok, false, forAsset ? { kind: 'asset', asset: forAsset } : { kind: 'register' }, notes);
    else if (notes.length) setMessage({ error: true, text: notes.join('；') });
  };

  /** 做好的文件按编号命名，批量导回 */
  const returnFiles = (chosen: File[]) => {
    const { matched, unmatched } = matchReturned(
      store.values(),
      chosen.map((f) => f.name),
    );
    const list = matched.flatMap((m) => {
      const file = chosen.find((f) => f.name === m.name);
      return file ? [{ file, path: m.path }] : [];
    });
    const notes = unmatched.length ? [`没有对上编号的文件：${unmatched.join('、')}`] : [];
    if (list.length) void upload(list, false, { kind: 'returned', map: matched }, notes);
    else setMessage({ error: true, text: notes.join('；') || '没有选文件。' });
  };

  const exportNeeds = (format: 'csv' | 'json') => {
    const rows = needRows(values);
    const manifest = asRecord(values['project.yaml']);
    const base = `素材需求-${asText(manifest.id) || dir}`;
    if (format === 'csv') download(`${base}.csv`, needCsv(rows), 'text/csv;charset=utf-8');
    else
      download(
        `${base}.json`,
        needJson({ id: asText(manifest.id) || dir, name: asText(manifest.name) }, rows),
        'application/json',
      );
    setMessage({ text: `已导出 ${rows.length} 项占位素材。` });
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const { asset, withFile } = deleting;
    const file = asText(asset.value.file);
    const latest = store.values();
    const fresh = assetRefs(latest).find((a) => a.id === asset.id);
    if (fresh) store.apply('删除素材', removeAsset(latest, fresh.index));
    setSelected(null);
    if (withFile && has(file)) {
      await api.deleteMedia(dir, file).catch((e: Error) => setMessage({ error: true, text: e.message }));
      await refresh().catch(() => undefined);
    }
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-h-0 flex-col px-6 py-6">
        <header className="shrink-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">素材（{assets.length}）</h1>
            {counts.map(([s, n]) => (
              <Badge key={s} variant="outline">
                {STATUS_LABELS[s]} {n}
              </Badge>
            ))}
            <span className="flex-1" />
            <Button
              size="sm"
              variant="outline"
              disabled={!counts[0]?.[1]}
              onClick={() => exportNeeds('csv')}
              title="还是占位的素材，Excel 可直接打开"
            >
              <Download />
              需求清单 CSV
            </Button>
            <Button size="sm" variant="outline" disabled={!counts[0]?.[1]} onClick={() => exportNeeds('json')}>
              JSON
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => returner.current?.click()}
              title="文件名就是素材编号，如 bg_dock.jpg"
            >
              <PackageCheck />
              按编号导回
            </Button>
            <input
              ref={returner}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => {
                const chosen = [...(e.target.files ?? [])];
                e.target.value = '';
                if (chosen.length) returnFiles(chosen);
              }}
            />
            <Button size="sm" disabled={busy} onClick={() => picker.current?.click()}>
              <Upload />
              {busy ? '正在导入……' : '导入文件'}
            </Button>
            <input
              ref={picker}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => {
                const chosen = [...(e.target.files ?? [])];
                e.target.value = '';
                choose(chosen);
              }}
            />
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            导入会把文件复制进工程的 media/ 文件夹并登记。支持 mp4、webm、jpg、png、webp、mp3、m4a、wav、ogg，不做转码。
            需求清单列出还是占位的素材；做好的文件按编号命名（如 bg_dock.jpg），点"按编号导回"一次导入，状态改为初稿。
          </p>
          {message && (
            <p className={cn('mb-3 text-sm', message.error ? 'text-destructive' : 'text-muted-foreground')}>
              {message.text}
            </p>
          )}

          <div className="mb-3 grid grid-cols-2 gap-2 xl:grid-cols-[minmax(0,1fr)_8rem_8rem]">
            <Input
              className="col-span-2 h-7 xl:col-span-1"
              placeholder="按名称、标识、文件名、描述查找"
              value={filter.text}
              onChange={(e) => setFilter({ ...filter, text: e.target.value })}
            />
            <Choice
              size="sm"
              value={filter.type}
              empty="全部类型"
              options={options(ASSET_TYPE_LABELS)}
              onChange={(type) => setFilter({ ...filter, type })}
            />
            <Choice
              size="sm"
              value={filter.status}
              empty="全部状态"
              options={[...options(STATUS_LABELS), { value: UNUSED, label: '没用到的占位' }]}
              onChange={(status) => setFilter({ ...filter, status })}
            />
          </div>
          {unused.size > 0 && filter.status !== UNUSED && (
            <p className="mb-3 text-xs text-amber-700 dark:text-amber-400">
              有 {unused.size} 个占位素材没被剧情或立绘用到（删掉引用时不会自动删它们）。
              <button type="button" className="ms-1 underline" onClick={() => setFilter({ ...filter, status: UNUSED })}>
                只看这些
              </button>
            </p>
          )}
        </header>
        <div className="min-h-0 flex-1 rounded-xl ring-1 ring-foreground/10">
          <Table containerClassName="h-full rounded-xl">
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">预览</TableHead>
                <TableHead>名称 / 标识</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>文件</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>引用</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((a) => {
                const file = asText(a.value.file);
                const exists = has(file);
                const size = files.find((m) => m.path === file)?.size;
                const status = asText(a.value.status) || 'placeholder';
                return (
                  <TableRow
                    key={`${a.index}-${a.id}`}
                    data-state={a === current ? 'selected' : undefined}
                    className="cursor-pointer"
                    onClick={() => setSelected(a.id)}
                  >
                    <TableCell>
                      <Preview dir={dir} path={file} exists={exists} />
                    </TableCell>
                    <TableCell className="max-w-56">
                      <div className="truncate text-sm font-medium" title={assetLabel(a.value)}>
                        {assetLabel(a.value) || '未命名素材'}
                      </div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {a.id || <span className="text-destructive">（缺少标识）</span>}
                      </div>
                      {asText(a.value.description) && (
                        <div className="truncate text-xs text-muted-foreground" title={asText(a.value.description)}>
                          {asText(a.value.description)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{ASSET_TYPE_LABELS[asText(a.value.type)] ?? asText(a.value.type)}</TableCell>
                    <TableCell className="max-w-64">
                      <div className="truncate font-mono text-xs" title={file}>
                        {file}
                      </div>
                      <div
                        className={cn(
                          'text-xs',
                          exists ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400',
                        )}
                      >
                        {media === null ? '' : exists ? formatSize(size ?? 0) : '文件还没有'}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={status === 'final' ? 'default' : status === 'draft' ? 'secondary' : 'outline'}>
                        {STATUS_LABELS[status] ?? status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {usage.get(a.id)?.length ?? 0}
                      {unused.has(a.id) && (
                        <div
                          className="text-xs text-amber-700 dark:text-amber-400"
                          title="没被剧情或立绘用到的占位素材"
                        >
                          没用到
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!shown.length && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    {assets.length ? '没有符合条件的素材。' : '还没有素材。点"导入文件"把视频、图片、声音加进来。'}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>

        {loose.length > 0 && (
          <section className="mt-6 flex max-h-[35%] min-h-0 shrink-0 flex-col">
            <h2 className="shrink-0 text-base font-semibold">没登记的文件（{loose.length}）</h2>
            <p className="mb-2 shrink-0 text-xs text-muted-foreground">
              media/ 里有、素材清单里没有的文件。登记后剧情里才能用。
            </p>
            <div className="flex min-h-0 flex-col gap-1.5 overflow-y-auto">
              {loose.map((m) => (
                <div key={m.path} className="flex items-center gap-3 rounded-lg border px-3 py-1.5">
                  <Preview dir={dir} path={m.path} exists />
                  <span className="flex-1 truncate font-mono text-xs">{m.path}</span>
                  <span className="text-xs text-muted-foreground">{formatSize(m.size)}</span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => store.apply('登记素材', registerFiles(store.values(), [m.path]))}
                  >
                    登记
                  </Button>
                  <Button variant="ghost" size="icon-xs" title="移到回收站" onClick={() => setDeletingFile(m.path)}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <aside className="overflow-y-auto border-l border-border bg-background">
        {current ? (
          <AssetDetail
            key={current.index}
            asset={current}
            media={files}
            usage={usage.get(current.id) ?? []}
            onUpload={choose}
            onRenamed={setSelected}
            onDelete={(asset) => {
              const file = asText(asset.value.file);
              const shared = assets.some((x) => x !== asset && asText(x.value.file) === file);
              setDeleting({ asset, withFile: has(file) && !shared });
            }}
          />
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">点一行素材查看和编辑。</p>
        )}
      </aside>

      <Confirm
        open={!!pending}
        title="覆盖同名文件？"
        description={`media/ 里已经有：${pending?.conflicts.map((c) => c.path).join('、') ?? ''}。旧文件会移到 .trash 文件夹。`}
        action="覆盖"
        onConfirm={() => pending && void upload(pending.conflicts, true, pending.target)}
        onClose={() => setPending(null)}
      />
      <Confirm
        open={!!deleting}
        title={`删除素材"${deleting ? assetLabel(deleting.asset.value) : ''}"？`}
        description={
          deleting && (
            <span className="flex flex-col gap-2">
              <span>
                从素材清单里删掉这一项（可以撤销）。
                {(usage.get(deleting.asset.id)?.length ?? 0) > 0 &&
                  `它还被 ${usage.get(deleting.asset.id)?.length} 处引用，检查会报错。`}
              </span>
              {has(asText(deleting.asset.value.file)) && (
                <label className="flex items-center gap-2 text-foreground">
                  <Checkbox
                    checked={deleting.withFile}
                    onCheckedChange={(withFile) => setDeleting({ ...deleting, withFile })}
                  />
                  同时把文件 {asText(deleting.asset.value.file)} 移到 .trash 文件夹（不能撤销）
                </label>
              )}
            </span>
          )
        }
        action="删除"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />
      <Confirm
        open={!!deletingFile}
        title="把文件移到回收站？"
        description={`${deletingFile ?? ''} 会移到工程里的 .trash 文件夹。`}
        action="移走"
        onConfirm={() => {
          if (!deletingFile) return;
          void api
            .deleteMedia(dir, deletingFile)
            .then(refresh)
            .catch((e: Error) => setMessage({ error: true, text: e.message }));
        }}
        onClose={() => setDeletingFile(null)}
      />
    </div>
  );
}
