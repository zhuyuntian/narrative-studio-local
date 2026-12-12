/**
 * 模块「回溯」（EDITOR_PLAN 第 13 节，决策 #42）：选错了回去重选。
 * - 走到中途坏结局：演出放完后可以回到选择。结局节点上的 ext.rewind.after 决定回到哪里：
 *   last 最近的选择 / choice 指定的选择 / end 真正结束；不填时按章自动：不是最后一章的结局回到最近的选择，最后一章真正结束。
 * - "回到哪里"由这里根据状态算出来（rewindTarget），播放端照它截断操作记录重放；内核不读时间，结果确定。
 * - 剧情树、何时可跳、探索记录由播放端按模块设置做，探索记录不在一局的状态里。
 */
import { Id, type GameState, type ModuleDef, type RewindTarget, type Run } from '@studio/kernel';
import { z } from 'zod';
import type { ChaptersService } from './chapters.ts';
import { rewindData } from './data-editors.ts';

declare module '@studio/kernel' {
  interface CommandMap {
    /** 走到了结束节点；back 不为 null 表示这是坏结局，可以回到选择 */
    endReached: { flowId: string; nodeId: string; back: RewindBack | null };
  }
}

/** 坏结局后回到哪里 */
export type RewindBack = { to: 'last' } | { to: 'choice'; flow: string; node: string };

const Config = z
  .object({
    /** 剧情树上何时可以跳回：chapterCleared 走完这一章后 / anytime 随时 / allCleared 全部通关后 */
    jump: z.enum(['chapterCleared', 'anytime', 'allCleared']).default('chapterCleared'),
    /** 没走过的分支：lock 显示锁着的"？" / text 显示选项文字 / hide 不显示 */
    unexplored: z.enum(['lock', 'text', 'hide']).default('lock'),
  })
  .strict();
export type RewindConfig = z.infer<typeof Config>;

const EndData = z.union([
  z.object({ after: z.literal('last') }).strict(),
  z.object({ after: z.literal('end') }).strict(),
  z.object({ after: z.literal('choice'), node: Id, flow: Id.optional() }).strict(),
]);
type EndData = z.infer<typeof EndData>;

interface State {
  /** 这一局停在坏结局时：在哪个结束节点、回到哪里 */
  fail: { flowId: string; nodeId: string; back: RewindBack } | null;
}

export interface RewindService {
  config: RewindConfig;
  /** 停在坏结局时回到哪里；不是坏结局返回 null */
  target(state: GameState): RewindTarget | null;
}

export const REWIND = 'rewind';

export const rewindModule: ModuleDef = {
  id: REWIND,
  config: () => Config,
  node: () => ({ end: EndData }),
  editor: rewindData,
  setup(ctx) {
    const config = Config.parse(ctx.config ?? {});
    const chapters = () => ctx.lookup<ChaptersService>('chapters');
    const lastChapter = (ctx.manifest.chapters ?? []).length - 1;
    const state = (run: Run) => run.moduleState<State>(REWIND);

    /** 结束节点的设置；不填时按章自动 */
    const backOf = (flowId: string, data: EndData | undefined): RewindBack | null => {
      const after = data?.after;
      if (after === 'end') return null;
      if (after === 'last') return { to: 'last' };
      if (after === 'choice') return { to: 'choice', flow: data?.flow ?? flowId, node: data?.node ?? '' };
      const place = chapters()?.place(flowId);
      return place && place.index < lastChapter ? { to: 'last' } : null;
    };

    const target = (s: GameState): RewindTarget | null => {
      const fail = (s.modules[REWIND] as State | undefined)?.fail;
      if (!fail) return null;
      const svc = chapters();
      const chapter = svc?.place(fail.flowId)?.chapter;
      const inChapter = s.choices.filter((c) => !svc || chapter === undefined || svc.place(c.flowId)?.chapter === chapter);
      const back = fail.back;
      const named =
        back.to === 'choice' ? [...inChapter].reverse().find((c) => c.flowId === back.flow && c.nodeId === back.node) : undefined;
      const hit = named ?? inChapter[inChapter.length - 1];
      return hit ? { kind: 'choice', actionIndex: hit.actionIndex, chosen: hit.chosen, point: hit.point } : { kind: 'chapterStart' };
    };

    const service: RewindService = { config, target };

    return {
      service,
      initState: (): State => ({ fail: null }),
      close(run) {
        const ph = run.state.phase;
        if (ph.k !== 'node') return;
        const node = run.project.flowById.get(ph.flowId)?.nodes[ph.nodeId];
        if (node?.type !== 'end') return;
        const back = backOf(ph.flowId, (node.ext as Record<string, unknown> | undefined)?.[REWIND] as EndData | undefined);
        state(run).fail = back ? { flowId: ph.flowId, nodeId: ph.nodeId, back } : null;
        run.emit({ t: 'endReached', flowId: ph.flowId, nodeId: ph.nodeId, back });
      },
      validate(v) {
        for (const f of ctx.flows) {
          for (const [nid, node] of Object.entries(f.nodes)) {
            const data = (node.ext as Record<string, unknown> | undefined)?.[REWIND] as EndData | undefined;
            if (data?.after !== 'choice') continue;
            const where = `剧情图 ${f.id} / 节点 ${nid}`;
            const flowId = data.flow ?? f.id;
            const target = v.project.flowById.get(flowId)?.nodes[data.node];
            if (!v.project.flowById.has(flowId)) v.add('error', 'flow', f.id, where, `失败后要回到的剧情图 ${flowId} 不存在`);
            else if (!target) v.add('error', 'flow', f.id, where, `失败后要回到的选择 ${data.node} 不存在（在 ${flowId} 里找不到）`);
            else if (target.type !== 'choice')
              v.add('error', 'flow', f.id, where, `失败后要回到的 ${data.node} 不是选项节点`);
          }
        }
      },
      sim: {
        rewind: (s) => target(s),
      },
    };
  },
};
