/** 画布的右键菜单：按种类列出可以添加的节点 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useProject } from './context.ts';

export const NODE_GROUPS = [
  ['story', '剧情'],
  ['logic', '逻辑'],
  ['flow', '跨图与结束'],
] as const;

interface Props {
  /** 相对画布左上角的位置（像素） */
  x: number;
  y: number;
  /** 右键的是节点时，新节点接在它后面 */
  after?: string;
  onPick: (type: string) => void;
  onClose: () => void;
}

export function NodeMenu({ x, y, after, onPick, onClose }: Props) {
  const { nodeEditors } = useProject();
  const all = [...nodeEditors.entries()];
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  // 靠近画布右边、下边时往回收，整个菜单留在画布里
  useLayoutEffect(() => {
    const el = box.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) return;
    const nx = Math.max(4, Math.min(x, parent.clientWidth - el.offsetWidth - 4));
    const ny = Math.max(4, Math.min(y, parent.clientHeight - el.offsetHeight - 4));
    setPos({ x: nx, y: ny });
  }, [x, y]);

  // 点菜单外面、按 Esc、窗口失焦时关掉
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={box}
      role="menu"
      aria-label={after ? `接在 ${after} 后面添加节点` : '添加节点'}
      className="absolute z-50 rounded-lg bg-popover p-1.5 text-popover-foreground shadow-md ring-1 ring-foreground/10"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="px-1.5 pt-0.5 pb-1.5 text-xs text-muted-foreground">
        {after ? (
          <>
            接在 <span className="font-mono text-foreground">{after}</span> 后面
          </>
        ) : (
          '在这里添加'
        )}
      </div>
      <div className="flex gap-1">
        {NODE_GROUPS.map(([group, label]) => (
          <div key={group} className="flex min-w-28 flex-col">
            <div className="px-1.5 py-1 text-xs text-muted-foreground">{label}</div>
            {all
              .filter(([, e]) => e.group === group)
              .map(([type, e]) => (
                <button
                  key={type}
                  type="button"
                  role="menuitem"
                  title={e.description}
                  className={`group-${group} flex items-center gap-2 rounded-md px-1.5 py-1 text-start text-sm whitespace-nowrap hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-none`}
                  onClick={() => {
                    onPick(type);
                    onClose();
                  }}
                >
                  <span className="size-2 shrink-0 rounded-full bg-(--kind)" />
                  {e.label}
                </button>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
