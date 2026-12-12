/**
 * 模块「关系阶段」：每个角色处在一个阶段上；剧情用 stage 效果升降阶段，可设门槛。
 */
import {
  ContentError,
  Expr,
  Id,
  asList,
  asRecord,
  asText,
  characterName,
  firstCharacter,
  type EditorContext,
  type ModuleDef,
  type Run,
} from '@studio/kernel';
import { z } from 'zod';
import { relationsData } from './data-editors.ts';

/** 编辑器里：从原始配置读出阶段列表 */
const stagesOf = (ctx: EditorContext): string[] =>
  asList(asRecord(ctx.configs.relations).stages).filter((s): s is string => typeof s === 'string');

declare module '@studio/kernel' {
  interface CommandMap {
    relationChange: { character: string; from: string; to: string };
  }
}

const Config = z
  .object({
    stages: z.array(Id).min(1),
    /** 阶段 → 编辑器里显示的中文名，可不填 */
    stageNames: z.record(Id, z.string()).default({}),
  })
  .strict();
const CharacterData = z.object({ initial: Id, thresholds: z.record(Id, Expr).default({}) }).strict();
type CharacterData = z.infer<typeof CharacterData>;
const StageSpec = z.object({ character: Id, to: Id }).strict();
type StageSpec = z.infer<typeof StageSpec>;

interface State {
  stage: Record<string, string>;
}

export interface RelationsService {
  stages: readonly string[];
  has(characterId: string): boolean;
  stageOf(run: Run, characterId: string): string;
  threshold(characterId: string, stage: string): string | undefined;
  /** 改变阶段并通知界面；阶段没变时什么也不做 */
  setStage(run: Run, characterId: string, to: string): void;
  /** 只改状态：供持有规则的模块授予它保留的阶段 */
  assign(run: Run, characterId: string, to: string): void;
  /** 保留阶段：剧情的 stage 效果不能设它，也不能作为初始阶段 */
  reserve(stage: string): void;
  forbidInitial(stage: string): void;
  onChange(listener: (run: Run, characterId: string, from: string, to: string) => void): void;
}

export const relationsModule: ModuleDef = {
  id: 'relations',
  config: () => Config,
  character: () => CharacterData,
  effects: { stage: StageSpec },
  editor: {
    ...relationsData,
    effects: {
      stage: {
        label: '改变关系阶段',
        fields: [
          { key: 'character', label: '角色', control: { kind: 'character' } },
          {
            key: 'to',
            label: '变为',
            control: { kind: 'select', options: (ctx) => stagesOf(ctx).map((s) => ({ value: s, label: s })) },
          },
        ],
        create: (ctx) => {
          const stages = stagesOf(ctx);
          return { character: firstCharacter(ctx), to: stages[1] ?? stages[0] ?? 'friend' };
        },
        summary: (s, ctx) => `${characterName(ctx, asText(s.character))} → ${asText(s.to)}`,
      },
    },
  },
  setup(ctx) {
    const config = ctx.config as z.infer<typeof Config>;
    const data = new Map(
      ctx.characters.flatMap((c) => (c.ext.relations ? [[c.id, c.ext.relations as CharacterData] as const] : [])),
    );
    const reserved = new Set<string>();
    const noInitial = new Set<string>();
    const listeners: Parameters<RelationsService['onChange']>[0][] = [];

    const stageOf = (run: Run, id: string) => {
      const s = run.moduleState<State>('relations').stage[id];
      if (s === undefined) throw new ContentError(`角色 ${id} 没有关系阶段`);
      return s;
    };
    const assign = (run: Run, id: string, to: string) => {
      run.moduleState<State>('relations').stage[id] = to;
    };

    const service: RelationsService = {
      stages: config.stages,
      has: (id) => data.has(id),
      stageOf,
      threshold: (id, stage) => data.get(id)?.thresholds[stage],
      setStage(run, id, to) {
        const from = stageOf(run, id);
        if (from === to) return;
        for (const l of listeners) l(run, id, from, to);
        assign(run, id, to);
        run.emit({ t: 'relationChange', character: id, from, to });
      },
      assign,
      reserve(stage) {
        reserved.add(stage);
        noInitial.add(stage);
      },
      forbidInitial: (stage) => void noInitial.add(stage),
      onChange: (l) => void listeners.push(l),
    };

    return {
      service,
      initState: (): State => ({ stage: Object.fromEntries([...data].map(([id, d]) => [id, d.initial])) }),
      fields: {
        stage: {
          get: stageOf,
          literal: (lit) => (config.stages.includes(lit) ? null : `关系阶段不存在 '${lit}'`),
        },
      },
      effects: {
        stage: {
          apply(run, spec, where) {
            const { character, to } = spec as StageSpec;
            const d = data.get(character);
            if (!d) throw new ContentError(`未知角色：${character}`);
            if (reserved.has(to) || !config.stages.includes(to)) throw new ContentError(`不能用 stage 效果设为 ${to}`);
            const threshold = d.thresholds[to];
            if (threshold && !run.test(threshold, character)) {
              run.diag(
                'stage_blocked',
                `${character} 未满足 ${to} 的门槛（${threshold}），阶段保持 ${stageOf(run, character)}`,
                where,
              );
              return;
            }
            service.setStage(run, character, to);
            run.normalize();
          },
          check(v, spec, kind, id, where) {
            const { character, to } = spec as StageSpec;
            if (!data.has(character)) v.add('error', kind, id, where, `未知角色 ${character}`);
            if (!config.stages.includes(to)) v.add('error', kind, id, where, `关系阶段不存在 ${to}`);
            if (reserved.has(to)) v.add('error', kind, id, where, `阶段 ${to} 由规则授予，不能用 stage 效果直接设置`);
          },
        },
      },
      invariants(run) {
        return Object.entries(run.moduleState<State>('relations').stage)
          .filter(([, s]) => !config.stages.includes(s))
          .map(([id, s]) => `${id} 的关系阶段不存在：${s}`);
      },
      validate(v) {
        for (const [id, d] of data) {
          const where = `角色 ${id}`;
          if (!config.stages.includes(d.initial)) v.add('error', 'character', id, where, `关系阶段不存在 ${d.initial}`);
          if (noInitial.has(d.initial)) v.add('error', 'character', id, where, `初始阶段不能是 ${d.initial}`);
          for (const [stage, src] of Object.entries(d.thresholds)) {
            if (!config.stages.includes(stage)) v.add('error', 'character', id, where, `关系阶段不存在 ${stage}`);
            v.expr(src, 'character', id, `${where} / ${stage} 门槛`, id);
          }
        }
      },
    };
  },
};
