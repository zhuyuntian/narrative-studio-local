/** 深浅色：跟随系统，或手动指定（记在本机）。和 web_v4 一样靠 <html class="dark"> 切换 */
import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark' | 'system';
const KEY = 'studio-theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

const stored = localStorage.getItem(KEY);
let theme: Theme = stored === 'light' || stored === 'dark' ? stored : 'system';

export const resolvedTheme = (): 'light' | 'dark' => (theme === 'system' ? (media.matches ? 'dark' : 'light') : theme);

function apply() {
  const mode = resolvedTheme();
  document.documentElement.classList.toggle('dark', mode === 'dark');
  document.documentElement.style.colorScheme = mode;
  for (const l of listeners) l();
}

media.addEventListener('change', apply);
apply();

export function setTheme(next: Theme) {
  theme = next;
  if (next === 'system') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, next);
  apply();
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};

export const useResolvedTheme = () => useSyncExternalStore(subscribe, resolvedTheme);
