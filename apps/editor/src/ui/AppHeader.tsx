/** 顶栏（照 web_v4 的 AppHeader）：左边标志与路径，右边由页面放保存状态等，最右是深浅色切换 */
import type { ReactNode } from 'react';
import { ThemeToggle } from './parts.tsx';

export function AppHeader({ crumbs, children }: { crumbs?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-4">
      <a href="#/" className="flex items-center gap-2 text-foreground no-underline" title="工程列表">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
          叙
        </span>
        <span className="text-sm font-semibold">叙事工坊</span>
      </a>
      {crumbs && <nav className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">{crumbs}</nav>}
      <div className="ms-auto flex items-center gap-2">
        {children}
        <ThemeToggle />
      </div>
    </header>
  );
}
