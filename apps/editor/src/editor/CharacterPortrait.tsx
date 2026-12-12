/** 人物立绘：完整展示、双向调整尺寸，以及悬停和点击大图预览。 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Expand, MoveDiagonal2, RotateCcw, UserRound, X } from 'lucide-react';
import { Button } from '@studio/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@studio/ui/components/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/ui/components/tooltip';

type Size = { width: number; height: number };
const DEFAULT_SIZE: Size = { width: 244, height: 340 };
const limit = (size: Size, maxWidth = 480): Size => ({
  width: Math.round(Math.max(112, Math.min(maxWidth, size.width))),
  height: Math.round(Math.max(224, Math.min(720, size.height))),
});

function savedSize(key: string): Size {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Size | null;
    if (value && Number.isFinite(value.width) && Number.isFinite(value.height)) return limit(value);
  } catch {
    /* 无法读取偏好时使用默认尺寸。 */
  }
  return DEFAULT_SIZE;
}

export function CharacterPortrait({
  name,
  url,
  note,
  hasPortrait,
  storageKey,
}: {
  name: string;
  url: string | null;
  note: string;
  hasPortrait: boolean;
  storageKey: string;
}) {
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState(() => savedSize(storageKey));
  const currentSize = useRef(size);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; size: Size } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const available = !!url && !failed;
  const maxWidth = () => Math.max(112, Math.min(480, (frame.current?.parentElement?.clientWidth ?? 1000) * 0.48));
  const update = (next: Size, save = false) => {
    const value = limit(next, maxWidth());
    currentSize.current = value;
    setSize(value);
    if (save) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(value));
      } catch {
        /* 仍可在当前页面调整。 */
      }
    }
  };
  const finish = (event: ReactPointerEvent<HTMLButtonElement>, cancel = false) => {
    if (drag.current?.pointer !== event.pointerId) return;
    const start = drag.current.size;
    drag.current = null;
    setResizing(false);
    update(cancel ? start : currentSize.current, !cancel);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <>
      <div
        ref={frame}
        className="relative min-w-28 overflow-hidden border-r bg-gradient-to-br from-primary/10 via-muted to-background"
        style={{ width: size.width, minHeight: size.height, maxWidth: 'min(48cqw, 480px)' }}
      >
        {available ? (
          <Tooltip open={hovered && !resizing && !expanded} onOpenChange={setHovered}>
            <TooltipTrigger
              aria-label={`放大查看${name}立绘`}
              className="absolute inset-x-0 top-0 bottom-9 cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => {
                setHovered(false);
                setExpanded(true);
              }}
            >
              <img
                src={url}
                alt={`${name}的人物立绘`}
                loading="lazy"
                decoding="async"
                draggable={false}
                className="h-full w-full object-contain object-center p-2"
                onError={() => setFailed(true)}
              />
              <span className="absolute top-3 right-3 rounded-md bg-background/70 p-1.5 text-muted-foreground">
                <Expand className="size-3.5" aria-hidden="true" />
              </span>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              sideOffset={12}
              aria-label={`${name}立绘大图预览`}
              className="flex w-[min(420px,calc(100vw-32px))] max-w-none flex-col gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-2xl"
            >
              <span className="self-start text-sm font-medium">{name} · 人物立绘</span>
              <img src={url} alt={`${name}的完整立绘预览`} className="h-[min(65vh,600px)] w-full object-contain" />
              <span className="text-[11px] text-muted-foreground">点击立绘可打开大图</span>
            </TooltipContent>
          </Tooltip>
        ) : (
          <div
            className="absolute inset-x-0 top-0 bottom-9 flex flex-col items-center justify-center gap-2 px-3 text-center text-muted-foreground"
            title={note || undefined}
          >
            <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-background/70 ring-1 ring-foreground/10">
              <UserRound className="size-6" aria-hidden="true" />
            </span>
            <span className="text-xs font-medium">{hasPortrait ? '立绘待补充' : '尚未设置立绘'}</span>
            <span className="text-[10px] leading-relaxed">在角色资料中完善人物形象</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex h-9 items-center gap-1 border-t bg-background/60 ps-3 pe-1">
          <span className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">
            {available ? '悬停看大图' : '人物立绘'}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`重置${name}立绘尺寸`}
            title="恢复默认尺寸"
            onClick={() => update(DEFAULT_SIZE, true)}
          >
            <RotateCcw className="size-3" />
          </Button>
          <button
            type="button"
            aria-label={`调整${name}立绘尺寸`}
            title="拖动调整宽高；方向键微调，双击重置"
            className="flex size-7 shrink-0 touch-none cursor-nwse-resize items-center justify-center rounded text-muted-foreground select-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            onPointerDown={(event) => {
              if (event.button !== 0 || !frame.current) return;
              event.preventDefault();
              const bounds = frame.current.getBoundingClientRect();
              drag.current = {
                pointer: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                size: { width: bounds.width, height: bounds.height },
              };
              currentSize.current = drag.current.size;
              setHovered(false);
              setResizing(true);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              if (start?.pointer !== event.pointerId) return;
              update({
                width: start.size.width + event.clientX - start.x,
                height: start.size.height + event.clientY - start.y,
              });
            }}
            onPointerUp={(event) => finish(event)}
            onPointerCancel={(event) => finish(event, true)}
            onLostPointerCapture={(event) => finish(event)}
            onDoubleClick={() => update(DEFAULT_SIZE, true)}
            onKeyDown={(event) => {
              const delta: Record<string, [number, number]> = {
                ArrowLeft: [-16, 0],
                ArrowRight: [16, 0],
                ArrowUp: [0, -16],
                ArrowDown: [0, 16],
              };
              const step = delta[event.key];
              if (!step) return;
              event.preventDefault();
              const bounds = frame.current?.getBoundingClientRect();
              update(
                { width: (bounds?.width ?? size.width) + step[0], height: (bounds?.height ?? size.height) + step[1] },
                true,
              );
            }}
          >
            <MoveDiagonal2 className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <Dialog open={expanded && available} onOpenChange={setExpanded}>
        <DialogContent showCloseButton={false} className="w-[min(960px,calc(100vw-32px))] max-w-none sm:max-w-none">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>{name} · 人物立绘</DialogTitle>
            <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="关闭立绘大图" />}>
              <X />
            </DialogClose>
          </div>
          <DialogDescription className="sr-only">完整展示人物立绘，按 Esc 或关闭按钮返回。</DialogDescription>
          {url && <img src={url} alt={`${name}的完整立绘大图`} className="h-[75vh] w-full object-contain" />}
        </DialogContent>
      </Dialog>
    </>
  );
}
