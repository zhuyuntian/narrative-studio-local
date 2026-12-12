/**
 * 日历看板（总览"章节地图"标签里切换，决策 #30、#46）：横轴是天，纵轴是时段。
 * 固定剧情实色、条件剧情虚线，按优先级排，多了先收起；兜底分组只在格子底部计数。点剧情打开它的画布。
 */
import { useMemo, useState } from 'react';
import { cn } from '@studio/ui/lib/utils';
import { calendarBoard, type BoardCell } from '../model/board.ts';
import { scheduleOf } from '../model/events.ts';
import { namesOf } from '../model/names.ts';
import { flowHref } from '../route.ts';
import { useProject } from './context.ts';

/** 一个格子先显示几条，其余收起 */
const SHOWN = 4;

export function CalendarBoard() {
  const { values, dir } = useProject();
  const names = useMemo(() => namesOf(values), [values]);
  const board = useMemo(() => calendarBoard(values, scheduleOf(values, names), names), [values, names]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (!board) return <p className="text-sm text-muted-foreground">没有启用日历，没有看板。</p>;
  const toggle = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="board-chip board-chip-fixed px-1.5">实色</span>固定剧情：那天那个时段一定发生
        </span>
        <span className="flex items-center gap-1.5">
          <span className="board-chip px-1.5">虚线</span>条件剧情：条件满足时可能出现，同一格里排在前面的优先
        </span>
        <span>底部数字：没有别的内容时才播的分组</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl ring-1 ring-foreground/10">
        <table className="board-table">
          <thead>
            <tr>
              <th className="board-corner" />
              {board.days.map((d) => (
                <th key={d}>第 {d} 天</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {board.slots.map((slot, si) => (
              <tr key={slot.id}>
                <th className="board-slot">{slot.label}</th>
                {board.days.map((d, di) => {
                  const key = `${si}:${di}`;
                  const cell = board.cells[si]?.[di] ?? { chips: [], counts: [] };
                  return (
                    <td key={d}>
                      <Cell
                        cell={cell}
                        dir={dir}
                        expanded={open.has(key)}
                        onToggle={() => toggle(key)}
                        character={names.character}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Cell({
  cell,
  dir,
  expanded,
  onToggle,
  character,
}: {
  cell: BoardCell;
  dir: string;
  expanded: boolean;
  onToggle(): void;
  character(id: string): string;
}) {
  const chips = expanded ? cell.chips : cell.chips.slice(0, SHOWN);
  const hidden = cell.chips.length - SHOWN;
  return (
    <div className="flex h-full flex-col gap-1">
      {chips.map((c) => (
        <a
          key={c.id}
          href={flowHref(dir, c.id)}
          title={`${c.title}${c.owner && c.owner !== 'common' ? `（${character(c.owner)}）` : ''}\n${c.summary}`}
          className={cn('board-chip', c.fixed && 'board-chip-fixed')}
        >
          {c.title}
        </a>
      ))}
      {hidden > 0 && (
        <button type="button" className="self-start text-[11px] text-primary hover:underline" onClick={onToggle}>
          {expanded ? '收起' : `还有 ${hidden} 个`}
        </button>
      )}
      {cell.counts.length > 0 && (
        <div className="mt-auto flex flex-wrap gap-x-2 pt-1 text-[11px] text-muted-foreground">
          {cell.counts.map((k) => (
            <span key={k.kind} title={k.ids.join('\n')}>
              {k.label} {k.ids.length}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
