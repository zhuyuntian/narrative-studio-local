/**
 * 静态找"必然死循环"：沿着既不等玩家、也不看条件的节点走，如果回到走过的状态或调用越叠越深，就一定停不下来。
 * 带分支条件的循环可能正常结束，不在这里判定（运行时另有步数上限）。
 */
import type { AutoStep } from './module.ts';
import type { Project } from './project.ts';
import type { GameNode } from './schema.ts';
import { MAX_CALL_DEPTH } from './types.ts';

const MAX_WALK = 10_000;

interface At {
  flow: string;
  node: string;
}

const label = (a: At) => `${a.flow}/${a.node}`;

/** 每个循环返回一条路径，元素为 "剧情图/节点" */
export function findEndlessLoops(project: Project): string[][] {
  const found: string[][] = [];
  const doomed = new Set<string>();

  for (const f of project.flows) {
    if (f.status !== 'ready') continue;
    for (const nid of Object.keys(f.nodes)) {
      let at: At | null = { flow: f.id, node: nid };
      const stack: At[] = [];
      const path: string[] = [];
      const seen = new Map<string, number>();

      for (let i = 0; at && i < MAX_WALK; i++) {
        const here: string = label(at);
        if (doomed.has(here)) break;
        const key = `${here}|${stack.map(label).join(',')}`;
        const before = seen.get(key);
        if (before !== undefined || stack.length > MAX_CALL_DEPTH) {
          const loop = before !== undefined ? path.slice(before) : [...new Set(path)];
          found.push([...loop, loop[0] ?? here]);
          for (const p of path) doomed.add(p);
          break;
        }
        seen.set(key, path.length);
        path.push(here);

        const node: GameNode | undefined = project.flowById.get(at.flow)?.nodes[at.node];
        const auto: AutoStep | null | undefined = node ? project.nodes.get(node.type)?.auto?.(node) : null;
        if (!auto) break;
        const from: string = at.flow;
        const enter = (flowId: string): At | null => {
          const target = project.flowById.get(flowId);
          return target ? { flow: target.id, node: target.start } : null;
        };
        if (auto.kind === 'jump') at = enter(auto.flow);
        else if (auto.kind === 'call') {
          stack.push({ flow: from, node: auto.next });
          at = enter(auto.flow);
        } else at = { flow: from, node: auto.next };
        // 图播完：回到调用方；没有调用方就交还给流程，循环到此为止
        while (at && at.node === 'end') at = stack.pop() ?? null;
      }
    }
  }
  return found;
}
