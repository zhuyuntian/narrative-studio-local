/** 保存状态、撤销重做、检查结果数量；文件在编辑器外被改过时让用户选择 */
import { useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, LoaderCircle, Redo2, RotateCw, TriangleAlert, Undo2 } from 'lucide-react';
import { Button } from '@studio/ui/components/button';
import { Separator } from '@studio/ui/components/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/ui/components/tooltip';
import { api } from '../api.ts';
import { countBySeverity } from '../model/issues.ts';
import { isDirty } from '../model/store.ts';
import { checkHref } from '../route.ts';
import { useProject } from './context.ts';

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-sm" disabled={disabled ?? false} onClick={onClick} aria-label={label} />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function SaveBar() {
  const { dir, store, state, issues } = useProject();
  const docs = Object.entries(state.docs);
  const conflicts = docs.some(([, d]) => d.status === 'conflict');
  const failed = docs.filter(([, d]) => d.status === 'error');
  const saving = docs.some(([, d]) => d.status === 'saving');
  const dirty = docs.some(([, d]) => isDirty(d));
  const { errors, warnings } = countBySeverity(issues);

  let status = (
    <span className="flex items-center gap-1 text-muted-foreground">
      <CircleCheck className="size-3.5" />
      已保存
    </span>
  );
  if (conflicts) status = <span className="text-destructive">有冲突，未保存</span>;
  else if (failed.length) status = <span className="text-destructive">保存失败：{failed[0]?.[1].error}</span>;
  else if (saving)
    status = (
      <span className="flex items-center gap-1 text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin" />
        正在保存……
      </span>
    );
  else if (dirty) status = <span className="text-muted-foreground">有改动，稍后自动保存</span>;

  return (
    <div className="flex items-center gap-1 text-xs">
      <IconButton
        label={state.undo ? `撤销：${state.undo}（Ctrl+Z）` : '没有可撤销的操作'}
        disabled={!state.undo}
        onClick={() => store.undo()}
      >
        <Undo2 />
      </IconButton>
      <IconButton
        label={state.redo ? `重做：${state.redo}（Ctrl+Y）` : '没有可重做的操作'}
        disabled={!state.redo}
        onClick={() => store.redo()}
      >
        <Redo2 />
      </IconButton>
      <span className="ms-1">{status}</span>
      {failed.length > 0 && !conflicts && (
        <Button variant="outline" size="xs" onClick={() => void store.flush()}>
          <RotateCw />
          重试
        </Button>
      )}
      <Separator orientation="vertical" className="mx-2 h-4" />
      <a href={checkHref(dir)} className="flex items-center gap-2 no-underline" title="打开检查面板">
        {errors === 0 && warnings === 0 ? (
          <span className="text-muted-foreground">检查通过</span>
        ) : (
          <>
            {errors > 0 && (
              <span className="flex items-center gap-1 text-destructive">
                <CircleAlert className="size-3.5" />
                {errors} 个错误
              </span>
            )}
            {warnings > 0 && (
              <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                <TriangleAlert className="size-3.5" />
                {warnings} 个警告
              </span>
            )}
          </>
        )}
      </a>
    </div>
  );
}

/** 顶栏下方的冲突提示：每份冲突文档一行，让用户选用哪个版本 */
export function Conflicts() {
  const { dir, store, state } = useProject();
  const [busy, setBusy] = useState(false);
  const conflicts = Object.entries(state.docs)
    .filter(([, d]) => d.status === 'conflict')
    .map(([p]) => p);
  if (!conflicts.length) return null;

  const takeDisk = async (path: string) => {
    setBusy(true);
    try {
      const detail = await api.project(dir);
      store.adopt(path, detail.docs[path] ?? null);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm">
      {conflicts.map((path) => (
        <div key={path} className="flex flex-wrap items-center gap-2 py-0.5">
          <CircleAlert className="size-4 text-destructive" />
          <span>
            <code className="font-mono text-xs">{path}</code>{' '}
            在编辑器外被改过（或被删除、已存在），编辑器里的改动没有保存。
          </span>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void takeDisk(path)}>
            用磁盘上的版本（放弃我的改动）
          </Button>
          <Button variant="destructive" size="sm" disabled={busy} onClick={() => void store.overwrite(path)}>
            用我的版本覆盖
          </Button>
        </div>
      ))}
    </div>
  );
}
