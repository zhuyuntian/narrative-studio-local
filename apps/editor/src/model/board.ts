/**
 * 日历看板（EDITOR_PLAN 第 10.2 节，决策 #30、#46）：横轴是天（到日历的 endDay），纵轴是时段，
 * 回答"哪天哪个时段可能播什么"。排在日程前面的分组（主线、关系……）逐个列出：固定剧情实色，条件剧情虚线，
 * 按优先级排；排在日程后面的分组（日常、填充……）只在格子底部计数。天数读"天数"字段和条件里的 day 上下限。
 * 只读，不改格式；没有启用日历的工程没有看板。
 */
import { asText } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { dayRange } from './event-map.ts';
import { eventInfo, eventSummary, type Schedule } from './events.ts';
import type { Names } from './names.ts';
import { enabledIds, flowLabel, flowRefs } from './project.ts';

export interface BoardChip {
  id: string;
  title: string;
  owner: string;
  /** 某天某个时段必定发生（只在一天、没有条件） */
  fixed: boolean;
  rank: number;
  weight: number;
  /** 一句完整说明，鼠标停留时显示 */
  summary: string;
}

export interface BoardCount {
  kind: string;
  label: string;
  ids: string[];
}

export interface BoardCell {
  chips: BoardChip[];
  counts: BoardCount[];
}

export interface Board {
  days: number[];
  slots: { id: string; label: string }[];
  /** cells[时段][第几天 - 1] */
  cells: BoardCell[][];
}

interface Entry {
  id: string;
  slots: string[];
  from: number;
  to: number;
  late: boolean;
  kind: string;
  kindLabel: string;
  chip: BoardChip;
}

export function calendarBoard(values: DocValues, schedule: Schedule, names: Names): Board | null {
  if (!enabledIds(values).includes('calendar')) return null;
  const entries: Entry[] = [];
  let lastDay = schedule.endDay ?? 0;
  for (const f of flowRefs(values)) {
    if (!f.id) continue;
    const info = eventInfo(f.flow, f.id, schedule);
    const kind = info.kind;
    if (!info.trigger || !kind) continue;
    const early = schedule.early.includes(kind.group);
    const late = !early && schedule.late.includes(kind.group);
    if (!early && !late) continue;
    const range = dayRange(info.from, info.to, info.when);
    if (schedule.endDay === null) lastDay = Math.max(lastDay, range.from ?? 0, range.to ?? 0);
    const owner = asText(f.flow.owner);
    entries.push({
      id: f.id,
      slots: info.slots,
      from: range.from ?? 1,
      to: range.to ?? Infinity,
      late,
      kind: kind.id,
      kindLabel: kind.label,
      chip: {
        id: f.id,
        title: flowLabel(f.flow, f.id),
        owner,
        fixed: info.from !== undefined && info.from === info.to && (!info.when || info.when === 'true'),
        rank: kind.rank,
        weight: info.weight,
        summary: eventSummary(info, names, owner),
      },
    });
  }
  const days = Array.from({ length: Math.max(lastDay, 1) }, (_, i) => i + 1);
  const slots = names.slots.map((id) => ({ id, label: names.slot(id) }));
  const cells = slots.map((slot) =>
    days.map((day): BoardCell => {
      const here = entries.filter((e) => e.slots.includes(slot.id) && day >= e.from && day <= e.to);
      const chips = here
        .filter((e) => !e.late)
        .map((e) => e.chip)
        .sort((a, b) => Number(b.fixed) - Number(a.fixed) || b.rank - a.rank || b.weight - a.weight);
      const counts: BoardCount[] = [];
      for (const e of here.filter((x) => x.late)) {
        const c = counts.find((x) => x.kind === e.kind);
        if (c) c.ids.push(e.id);
        else counts.push({ kind: e.kind, label: e.kindLabel, ids: [e.id] });
      }
      return { chips, counts };
    }),
  );
  return { days, slots, cells };
}
