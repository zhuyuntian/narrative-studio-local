/** 编辑器里反复用到的小组合：表单项、下拉选择、确认框、深浅色切换。底层都是 @studio/ui 的组件 */
import type { ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@studio/ui/components/select';
import { cn } from '@studio/ui/lib/utils';
import { setTheme, useResolvedTheme } from './theme.ts';

/** 一个表单项：标题、控件、说明 */
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('mb-3 flex flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </label>
  );
}

export interface Option {
  value: string;
  label: string;
}

/**
 * 下拉选择。当前值不在候选里时（例如引用了已删除的东西）照样保留并标出来，不偷偷改掉。
 * empty 给出时多一个"空"选项，选它交出 ''。
 */
export function Choice({
  value,
  options,
  onChange,
  empty,
  className,
  size,
}: {
  value: string;
  options: readonly Option[];
  onChange(v: string): void;
  empty?: string;
  className?: string;
  size?: 'sm' | 'default';
}) {
  const known = value === '' ? empty !== undefined : options.some((o) => o.value === value);
  const items: Option[] = [
    ...(empty !== undefined ? [{ value: '', label: empty }] : []),
    ...(known ? [] : [{ value, label: value ? `${value}（不存在）` : '（未选）' }]),
    ...options,
  ];
  return (
    <Select value={value} items={items} onValueChange={(v) => onChange(v ?? '')}>
      <SelectTrigger className={cn('w-full min-w-0', className)} {...(size ? { size } : {})}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 需要确认的操作（删除等） */
export function Confirm({
  open,
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  action: string;
  onConfirm(): void;
  onClose(): void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ThemeToggle() {
  const mode = useResolvedTheme();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={() => setTheme(mode === 'dark' ? 'light' : 'dark')}
      title={mode === 'dark' ? '换成浅色' : '换成深色'}
    >
      {mode === 'dark' ? <Sun /> : <Moon />}
    </Button>
  );
}

/** 检查结果的严重程度标签 */
export function Severity({ level }: { level: string }) {
  return level === 'error' ? (
    <span className="inline-flex h-5 shrink-0 items-center rounded-4xl bg-destructive/10 px-2 text-xs font-medium text-destructive dark:bg-destructive/20">
      错误
    </span>
  ) : (
    <span className="inline-flex h-5 shrink-0 items-center rounded-4xl bg-amber-500/15 px-2 text-xs font-medium text-amber-700 dark:text-amber-400">
      警告
    </span>
  );
}
