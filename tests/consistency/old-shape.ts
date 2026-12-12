/** 把新引擎的状态、命令、诊断换算成旧引擎的形状，用于逐步比较 */
import type { Command, Diagnostic, GameState, Project, StepResult } from '@studio/kernel';
import '@studio/modules';

const origin = (o: string) => (o === 'closing' ? 'finale' : o);

function command(c: Command): unknown {
  switch (c.t) {
    case 'flowBegin':
      return { t: 'eventBegin', eventId: c.flowId, heroine: c.owner, tier: c.kind };
    case 'varChange':
      return { ...c, t: 'statDelta' };
    case 'relationChange':
      return { t: c.t, heroine: c.character, from: c.from, to: c.to };
    case 'endingBegin':
      return { t: c.t, heroine: c.character, ending: c.ending, title: c.title };
    case 'openSchedule':
      return { ...c, activities: c.activities.map(({ cost, ...a }) => ({ ...a, energy: cost })) };
    default:
      return c;
  }
}

function state(project: Project, s: GameState): unknown {
  const calendar = s.modules.calendar as { day: number; slot: number };
  const relations = s.modules.relations as { stage: Record<string, string> };
  const exclusive = s.modules.exclusive as { holder: string | null };
  const endings = s.modules.endings as { finale: unknown };
  const v = (key: string) => s.vars[key];
  const under = (prefix: string) =>
    Object.fromEntries(
      Object.entries(s.vars)
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, x]) => [k.slice(prefix.length), x]),
    );
  const { energy, ...stats } = under('player.');
  const p = s.pending;
  const ph = s.phase;
  let pending: unknown = p;
  if (p?.kind === 'choice') {
    const { flowId, ...rest } = p;
    pending = { ...rest, eventId: flowId };
  } else if (p?.kind === 'schedule' && p.resume) {
    pending = { ...p, resume: { eventId: p.resume.flowId, nodeId: p.resume.nodeId, ctx: origin(p.resume.origin) } };
  }
  return {
    schemaVersion: s.schemaVersion,
    contentVersion: s.contentVersion,
    rng: s.rng,
    run: { id: s.run.id, status: s.run.status === 'closing' ? 'finale' : s.run.status },
    time: { day: calendar.day, slotIndex: calendar.slot },
    player: { energy, stats },
    heroines: Object.fromEntries(
      project.characters.map((c) => [
        c.id,
        {
          affection: v(`${c.id}.affection`),
          trust: v(`${c.id}.trust`),
          mood: v(`${c.id}.mood`),
          traits: under(`${c.id}.trait.`),
          stage: relations.stage[c.id],
          flags: s.flags[c.id] ?? {},
        },
      ]),
    ),
    girlfriend: exclusive.holder,
    flags: s.flags[''] ?? {},
    seenEvents: Object.fromEntries(Object.entries(s.visits).map(([k, x]) => [k, { count: x.count, lastDay: x.stamp }])),
    phase:
      ph.k === 'idle'
        ? { k: 'slotStart' }
        : ph.k === 'closing'
          ? { k: 'finalePlay' }
          : ph.k === 'node'
            ? { k: 'node', eventId: ph.flowId, nodeId: ph.nodeId, stepIndex: ph.stepIndex, ctx: origin(ph.origin) }
            : ph,
    pending,
    finale: endings.finale,
    choices: s.choices.map(({ flowId, stamp, ...c }) => ({ ...c, eventId: flowId, day: stamp })),
    actionCount: s.actionCount,
  };
}

const diagnostic = (d: Diagnostic | { code: string; flowId?: string; eventId?: string; nodeId?: string }) => ({
  code: d.code,
  eventId: ('flowId' in d ? d.flowId : (d as { eventId?: string }).eventId) ?? null,
  nodeId: d.nodeId ?? null,
});

export const fromNew = (project: Project, r: StepResult) => ({
  state: state(project, r.state),
  commands: r.commands.map(command),
  diagnostics: r.diagnostics.map(diagnostic),
});

export const fromOld = (r: { state: unknown; commands: unknown[]; diagnostics: { code: string }[] }) => ({
  state: r.state,
  commands: r.commands,
  diagnostics: r.diagnostics.map(diagnostic),
});

/** 键排序后的 JSON，用于快速比较 */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );
}
