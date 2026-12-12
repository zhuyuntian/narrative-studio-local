/**
 * 源格式：word_one 的 content/（其 docs/CONTENT_SPEC.md）。取自 word_one 提交 aa748de 的
 * packages/content-schema/src/schema.ts。保持严格模式：源里出现不认识的字段时导入失败，避免悄悄丢内容。
 */
import { z } from 'zod';

export const ID_PATTERN = /^[a-z0-9_]+$/;
const Id = z.string().regex(ID_PATTERN, 'id 只能用小写字母、数字、下划线');
const Expr = z.string().min(1, '条件表达式不能为空');
const Scalar = z.union([z.boolean(), z.number(), z.string()]);

export const RELATION_STAGES = ['stranger', 'acquaintance', 'friend', 'crush', 'girlfriend', 'ex'] as const;
export const RelationStageSchema = z.enum(RELATION_STAGES);
export type RelationStage = z.infer<typeof RelationStageSchema>;

export const TIERS = ['story', 'relationship', 'daily', 'filler', 'ending'] as const;
export const ASSET_TYPES = ['video', 'image', 'portrait', 'bg', 'bgm', 'sfx'] as const;

/** 恰好一个键的对象：用于 step / effect，比 union 报错更清楚 */
function exactlyOneKey<T extends z.ZodRawShape>(label: string, shape: T) {
  const keys = Object.keys(shape);
  return z
    .object(shape)
    .partial()
    .strict(`${label} 只能使用 ${keys.join(' / ')} 之一`)
    .superRefine((v, ctx) => {
      const present = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined);
      if (present.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} 必须恰好包含一个键（${keys.join(' / ')}），实际为：${present.join(', ') || '无'}`,
        });
      }
    });
}

// ---------- 效果 ----------
export const EffectSchema = exactlyOneKey('效果', {
  add: z.object({ target: z.string(), value: z.number() }).strict(),
  set: z.object({ target: z.string(), value: z.number() }).strict(),
  flag: z.object({ name: z.string().min(1), value: Scalar }).strict(),
  stage: z
    .object({
      heroine: Id,
      to: RelationStageSchema.refine((s) => s !== 'girlfriend', '不能用 stage 升为女朋友，请用 confess 节点'),
    })
    .strict(),
  breakup: z.object({ heroine: Id }).strict(),
});
export type Effect = z.infer<typeof EffectSchema>;

// ---------- 步骤 ----------
const LineSchema = z
  .object({ who: z.string().min(1), text: z.string(), face: z.string().optional(), outfit: z.string().optional() })
  .strict();
export type Line = z.infer<typeof LineSchema>;

const VideoSchema = z.union([
  Id,
  z.object({ id: Id, skippable: z.boolean().optional(), caption: LineSchema.optional() }).strict(),
]);

export const StepSchema = exactlyOneKey('步骤', {
  video: VideoSchema,
  line: LineSchema,
  narration: z.string(),
  image: Id,
  bg: Id,
  bgm: Id,
  wait: z.number().nonnegative(),
  effect: EffectSchema,
});
export type Step = z.infer<typeof StepSchema>;

// ---------- 节点 ----------
const NodeRef = z.string().min(1);

export const NodeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('scene'), steps: z.array(StepSchema).min(1), next: NodeRef }).strict(),
  z
    .object({
      type: z.literal('choice'),
      prompt: z.string().optional(),
      idleVideo: Id.optional(),
      options: z
        .array(
          z
            .object({
              text: z.string().min(1),
              when: Expr.optional(),
              effects: z.array(EffectSchema).optional(),
              next: NodeRef,
            })
            .strict(),
        )
        .min(1),
    })
    .strict(),
  z.object({ type: z.literal('effect'), effects: z.array(EffectSchema).min(1), next: NodeRef }).strict(),
  z
    .object({
      type: z.literal('branch'),
      cases: z.array(z.object({ when: Expr, next: NodeRef }).strict()).min(1),
      else: NodeRef,
    })
    .strict(),
  z.object({ type: z.literal('confess'), heroine: Id, success: NodeRef, fail: NodeRef }).strict(),
  z.object({ type: z.literal('schedule'), next: NodeRef }).strict(),
  z.object({ type: z.literal('end'), ending: Id.optional(), steps: z.array(StepSchema).optional() }).strict(),
]);
export type GameNode = z.infer<typeof NodeSchema>;

// ---------- 事件 ----------
const RepeatSchema = z.union([
  z.enum(['once', 'always']),
  z
    .object({ cooldownDays: z.number().int().nonnegative().default(0), max: z.number().int().positive().optional() })
    .strict(),
]);
export type Repeat = z.infer<typeof RepeatSchema>;

export const EventSchema = z
  .object({
    id: Id,
    heroine: Id,
    tier: z.enum(TIERS),
    status: z.enum(['ready', 'draft']).default('ready'),
    title: z.string().optional(),
    ending: Id.optional(),
    trigger: z
      .object({
        slots: z.array(Id).min(1),
        days: z
          .object({ from: z.number().int().positive().optional(), to: z.number().int().positive().optional() })
          .strict()
          .optional(),
        when: Expr.default('true'),
      })
      .strict()
      .optional(),
    repeat: RepeatSchema.default('once'),
    weight: z.number().positive().default(1),
    start: NodeRef,
    nodes: z.record(z.string(), NodeSchema),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.tier === 'ending') {
      if (!e.ending) ctx.addIssue({ code: 'custom', path: ['ending'], message: '结局场景（tier: ending）必须写 ending' });
      if (e.trigger) ctx.addIssue({ code: 'custom', path: ['trigger'], message: '结局场景不写 trigger，由终局结算播放' });
    }
  });
export type GameEvent = z.infer<typeof EventSchema>;

// ---------- 女主 ----------
const EndingSchema = z.object({ id: Id, title: z.string().min(1), when: Expr.optional() }).strict();
export type EndingDef = z.infer<typeof EndingSchema>;

export const HeroineSchema = z
  .object({
    id: Id,
    name: z.string().min(1),
    profile: z.string().optional(),
    initial: z
      .object({
        affection: z.number(),
        trust: z.number(),
        mood: z.number(),
        stage: RelationStageSchema.refine((s) => s !== 'girlfriend' && s !== 'ex', '初始阶段不能是 girlfriend / ex'),
        traits: z.record(Id, z.number()).default({}),
      })
      .strict(),
    stageThresholds: z.record(RelationStageSchema, Expr).default({}),
    portraits: z
      .object({ default: Id, map: z.record(z.string(), z.record(z.string(), Id)) })
      .strict()
      .optional(),
    attitudeWhenOtherIsGirlfriend: z
      .object({
        moodDaily: z.number().default(0),
        affectionCap: z.number().optional(),
        dialogueTag: z.string().optional(),
      })
      .strict()
      .optional(),
    endings: z.array(EndingSchema).min(1, '至少要有一个结局（最后一项为兜底）'),
  })
  .strict();
export type Heroine = z.infer<typeof HeroineSchema>;

// ---------- 活动 ----------
export const ActivitySchema = z
  .object({
    id: Id,
    name: z.string().min(1),
    slots: z.array(Id).min(1),
    companion: Id.optional(),
    available: Expr.optional(),
    cost: z.object({ energy: z.number().nonnegative().default(0) }).strict().default({}),
    effects: z.array(EffectSchema).default([]),
    followEvents: z.array(Id).default([]),
  })
  .strict();
export type Activity = z.infer<typeof ActivitySchema>;

// ---------- 素材 ----------
export const AssetSchema = z
  .object({
    id: Id,
    type: z.enum(ASSET_TYPES),
    file: z.string().min(1),
    heroine: z.string().optional(),
    outfit: z.string().optional(),
    location: z.string().optional(),
    batch: z.string().optional(),
    status: z.enum(['placeholder', 'draft', 'final']).default('placeholder'),
    note: z.string().optional(),
  })
  .strict();
export type Asset = z.infer<typeof AssetSchema>;

// ---------- 全局 ----------
const RangeSchema = z.object({ min: z.number(), max: z.number() });

export const GameConfigSchema = z
  .object({
    version: z.string().min(1),
    calendar: z
      .object({ slots: z.array(Id).min(1), endDay: z.number().int().positive().nullable().default(null) })
      .strict(),
    player: z
      .object({
        energy: RangeSchema.extend({ start: z.number(), dailyRestore: z.number().default(0) }).strict(),
        stats: z.record(Id, RangeSchema.extend({ start: z.number() }).strict()).default({}),
      })
      .strict(),
    stats: z
      .object({
        affection: RangeSchema.strict(),
        trust: RangeSchema.strict(),
        mood: RangeSchema.extend({ dailyDecayTo: z.number().optional() }).strict(),
      })
      .strict(),
    traitAxes: z.array(z.object({ id: Id, low: z.string(), high: z.string() }).strict()).default([]),
    stages: z.array(z.string()).optional(),
    finale: z
      .object({ epilogues: z.array(EndingSchema).default([]) })
      .strict()
      .default({}),
  })
  .strict();
export type GameConfig = z.infer<typeof GameConfigSchema>;

export const ActivityListSchema = z.array(ActivitySchema);
export const AssetListSchema = z.array(AssetSchema);
export const EventListSchema = z.array(EventSchema);

/** 引擎吃的完整内容（已通过 schema 解析） */
export interface ContentBundle {
  game: GameConfig;
  heroines: Heroine[];
  events: GameEvent[];
  activities: Activity[];
  assets: Asset[];
}
