/**
 * 工程格式（内核部分）。节点与效果的种类由内核和已启用的模块共同决定，
 * 所以相关 schema 在运行时按模块清单拼出来（见 parse.ts）。
 */
import { z } from 'zod';

export const FORMAT_VERSION = 1;
export const ID_PATTERN = /^[a-z0-9_]+$/;
export const Id = z.string().regex(ID_PATTERN, 'id 只能用小写字母、数字、下划线');
export const Expr = z.string().min(1, '条件表达式不能为空');
export const ScalarSchema = z.union([z.boolean(), z.number(), z.string()]);
export const NodeRef = z.string().min(1);
export const RangeSchema = z.object({ min: z.number(), max: z.number() });

/** 恰好一个键的对象：用于 step / effect，比 union 报错更清楚 */
export function exactlyOneKey(label: string, shape: z.ZodRawShape) {
  const keys = Object.keys(shape);
  return z
    .object(shape)
    .partial()
    .strict(`${label} 只能使用 ${keys.join(' / ')} 之一`)
    .superRefine((v: Record<string, unknown>, ctx) => {
      const present = Object.keys(v).filter((k) => v[k] !== undefined);
      if (present.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} 必须恰好包含一个键（${keys.join(' / ')}），实际为：${present.join(', ') || '无'}`,
        });
      }
    });
}

/** 效果：恰好一个键，键名决定由谁执行 */
export type Effect = Record<string, unknown>;

export const LineSchema = z
  .object({
    who: z.string().min(1),
    text: z.string(),
    face: z.string().optional(),
    outfit: z.string().optional(),
    /** 配音素材 id */
    voice: Id.optional(),
  })
  .strict();
export type Line = z.infer<typeof LineSchema>;

export const VideoSchema = z.union([
  Id,
  z.object({ id: Id, skippable: z.boolean().optional(), caption: LineSchema.optional() }).strict(),
]);

export function stepSchema(effect: z.ZodTypeAny) {
  return exactlyOneKey('步骤', {
    video: VideoSchema,
    line: LineSchema,
    narration: z.string(),
    image: Id,
    bg: Id,
    bgm: Id,
    sfx: Id,
    wait: z.number().nonnegative(),
    effect,
  });
}

export interface Step {
  video?: z.infer<typeof VideoSchema>;
  line?: Line;
  narration?: string;
  image?: string;
  bg?: string;
  bgm?: string;
  sfx?: string;
  wait?: number;
  effect?: Effect;
}

/** 模块拼节点 schema 时可用的积木 */
export interface SchemaKit {
  effect: z.ZodTypeAny;
  step: z.ZodTypeAny;
}

/** 所有节点（含模块节点）都可以带的说明性字段，不影响运行 */
export const NodeMetaSchema = z.object({ title: z.string().optional(), note: z.string().optional() });
/** 模块挂在节点上的数据：模块 id → 数据（结构由模块的 node 声明） */
export const NodeExtSchema = z.record(z.string(), z.unknown());

/** 节点：type 决定由谁解释，其余字段由对应的 schema 约束 */
export interface GameNode {
  type: string;
  [field: string]: unknown;
}

// ---------- 工程清单 ----------
export const VariableSchema = z
  .object({
    min: z.number(),
    max: z.number(),
    initial: z.number(),
    /** 编辑器里显示的中文名，可不填 */
    label: z.string().optional(),
  })
  .strict();

export const ManifestSchema = z
  .object({
    format: z.literal(FORMAT_VERSION),
    id: Id,
    name: z.string().min(1),
    /** 内容版本，写进存档 */
    version: z.string().min(1),
    modules: z.array(Id).default([]),
    /** 编辑器显示名称；键仍是表达式或剧情中使用的标识。 */
    flagNames: z.record(z.string(), z.string()).optional(),
    kindNames: z.record(Id, z.string()).optional(),
    /** 不属于任何角色的数值变量，键如 player.energy */
    variables: z
      .record(z.string().regex(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/, '变量名形如 player.energy'), VariableSchema)
      .default({}),
    /** 开局直接播放的剧情图；由日历等模块驱动的工程可以不写 */
    entry: Id.optional(),
    /** 画面尺寸（像素），决定客户端的宽高比；不填按 1280×720 横屏 */
    screen: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).strict().optional(),
    /** 限时选择的默认秒数（选项节点上 timed 写 true 时用）；不填为 8 */
    choiceSeconds: z.number().positive().optional(),
    /** 两层的叫法，如 { chapter: 集, section: 场 }；不填为 章 / 节 */
    terms: z
      .object({ chapter: z.string().min(1), section: z.string().min(1) })
      .strict()
      .optional(),
    /** 章列表，顺序即章的顺序；每章的 sections 是它的小节（剧情图 id），顺序即小节顺序，第一个是开头小节 */
    chapters: z
      .array(
        z
          .object({
            id: Id,
            title: z.string().min(1),
            summary: z.string().optional(),
            sections: z.array(Id).default([]),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
export type Manifest = z.infer<typeof ManifestSchema>;

// ---------- 角色 ----------
export const CHARACTER_ROLES = ['protagonist', 'supporting', 'extra'] as const;
export type CharacterRole = (typeof CHARACTER_ROLES)[number];
export const CharacterSchema = z
  .object({
    id: Id,
    name: z.string().min(1),
    profile: z.string().optional(),
    /** 编辑器中的角色分类和排序；不参与运行规则。 */
    role: z.enum(CHARACTER_ROLES).optional(),
    sortWeight: z.number().int().nonnegative().optional(),
    portraits: z
      .object({
        default: Id,
        map: z.record(z.string(), z.record(z.string(), Id)),
        outfitNames: z.record(z.string(), z.string()).optional(),
        faceNames: z.record(z.string(), z.string()).optional(),
      })
      .strict()
      .optional(),
    /** 各模块挂在角色上的数据，键为模块 id */
    ext: z.record(Id, z.unknown()).default({}),
  })
  .strict();
export type Character = z.infer<typeof CharacterSchema>;

// ---------- 剧情图 ----------
export const FlowSchema = z
  .object({
    id: Id,
    /** 角色 id 或 common */
    owner: Id,
    /** 分类标签，含义由模块决定 */
    kind: Id,
    status: z.enum(['ready', 'draft']).default('ready'),
    title: z.string().optional(),
    start: NodeRef,
    nodes: z.record(z.string(), z.object({ type: z.string() }).passthrough()),
    /** 各模块挂在剧情图上的数据，键为模块 id */
    ext: z.record(Id, z.unknown()).default({}),
  })
  .strict();
export interface Flow extends Omit<z.infer<typeof FlowSchema>, 'nodes'> {
  nodes: Record<string, GameNode>;
}

// ---------- 素材 ----------
export const ASSET_TYPES = ['video', 'image', 'portrait', 'bg', 'bgm', 'sfx', 'voice'] as const;
export const AssetSchema = z
  .object({
    id: Id,
    /** 可修改的显示名称，不参与引用和文件匹配。 */
    name: z.string().optional(),
    type: z.enum(ASSET_TYPES),
    file: z.string().min(1),
    character: z.string().optional(),
    outfit: z.string().optional(),
    location: z.string().optional(),
    batch: z.string().optional(),
    status: z.enum(['placeholder', 'draft', 'final']).default('placeholder'),
    note: z.string().optional(),
    /** 画面或声音内容的描述，进素材需求清单 */
    description: z.string().optional(),
  })
  .strict();
export type Asset = z.infer<typeof AssetSchema>;

/** 通过结构解析的工程 */
export interface ProjectBundle {
  manifest: Manifest;
  /** 模块 id → 解析后的模块配置 */
  configs: Record<string, unknown>;
  characters: Character[];
  flows: Flow[];
  assets: Asset[];
}
