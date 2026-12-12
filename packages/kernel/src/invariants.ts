import { EngineError } from './errors.ts';
import type { Project } from './project.ts';
import { Run } from './run.ts';
import type { GameState } from './types.ts';

function violations(r: Run): string[] {
  const out: string[] = [];
  for (const d of r.project.variables.values()) {
    const x = r.state.vars[d.key] ?? NaN;
    if (!(x >= d.min && x <= d.max)) out.push(`${d.key}=${x} 超出范围 [${d.min}, ${d.max}]`);
  }
  if (r.state.run.status === 'finished' && r.state.pending?.kind !== 'finished') out.push('周目已结束但仍在等待输入');
  for (const m of r.project.modules) out.push(...(m.hooks.invariants?.(r) ?? []));
  return out;
}

/** 内核与各模块声明的规则。返回违反项列表 */
export function checkInvariants(project: Project, state: GameState): string[] {
  return violations(new Run(project, state));
}

export function assertInvariants(run: Run): void {
  const v = violations(run);
  if (v.length) throw new EngineError(`不变量被破坏：\n- ${v.join('\n- ')}`);
}
