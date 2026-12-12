/**
 * 各模块挂在工程、角色、剧情图上的数据怎么在编辑器里填（模块配置、角色 ext、剧情图 ext）。
 * 节点和效果的声明写在各模块文件里；这里单独放，免得模块文件太长。只是数据和纯函数。
 */
import {
  asList,
  asRecord,
  asText,
  characterName,
  configOf,
  keysOf,
  textsOf,
  type Control,
  type EditorContext,
  type FieldDecl,
  type ModuleEditor,
  type Option,
  type PlayOption,
} from '@studio/kernel';

type Data = Pick<ModuleEditor, 'label' | 'description' | 'config' | 'character' | 'flow' | 'node' | 'play'>;

// ---------- 从原始配置里取候选 ----------

const statKeys = (ctx: EditorContext) => keysOf(configOf(ctx, 'stats').character);
const traitIds = (ctx: EditorContext) =>
  asList(configOf(ctx, 'stats').traits)
    .map((t) => asText(asRecord(t).id))
    .filter(Boolean);
const stages = (ctx: EditorContext) => textsOf(configOf(ctx, 'relations').stages);
const slots = (ctx: EditorContext) => textsOf(configOf(ctx, 'calendar').slots);
const poolGroups = (ctx: EditorContext) => [
  ...new Set(
    Object.values(asRecord(configOf(ctx, 'pool').kinds))
      .map((k) => asText(asRecord(k).group))
      .filter(Boolean),
  ),
];
const flowKinds = (ctx: EditorContext) => [...new Set(ctx.flows.map((f) => f.kind ?? '').filter(Boolean))];
const flowIds = (ctx: EditorContext) => ctx.flows.map((f) => f.id).filter(Boolean);
const options = (list: string[]): Option[] => list.map((v) => ({ value: v, label: v }));
const labelsOf =
  (module: string, field: string) =>
  (ctx: EditorContext): Record<string, string> =>
    Object.fromEntries(
      Object.entries(asRecord(configOf(ctx, module)[field])).map(([id, value]) => [id, asText(value)]),
    );
const stageLabels = labelsOf('relations', 'stageNames');
const slotLabels = labelsOf('calendar', 'slotNames');
const groupLabels = labelsOf('pool', 'groupNames');
const statLabels = (ctx: EditorContext): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(asRecord(configOf(ctx, 'stats').character)).map(([id, value]) => [
      id,
      asText(asRecord(value).label) || id,
    ]),
  ),
  ...Object.fromEntries(
    asList(configOf(ctx, 'stats').traits).map((trait) => {
      const t = asRecord(trait);
      return [asText(t.id), asText(t.label) || `${asText(t.low)}—${asText(t.high)}`];
    }),
  ),
});

const obj = (fields: FieldDecl[]): Control => ({ kind: 'object', fields });
const num = (integer = false, min?: number): Control => ({
  kind: 'number',
  ...(integer ? { integer } : {}),
  ...(min === undefined ? {} : { min }),
});
const text = (suggest?: (ctx: EditorContext) => string[], placeholder?: string): Control => ({
  kind: 'text',
  ...(suggest ? { suggest } : {}),
  ...(placeholder ? { placeholder } : {}),
});
const pick = (
  list: (ctx: EditorContext) => string[],
  labels?: (ctx: EditorContext) => Record<string, string>,
): Control => ({
  kind: 'select',
  options: (ctx) =>
    options(list(ctx)).map((option) => ({ ...option, label: labels?.(ctx)[option.value] || option.value })),
});

// ---------- 角色数值 ----------

export const statsData: Data = {
  label: '角色数值',
  description: '给每个角色一组带范围的数值（好感、信任、心情……），条件里写作 角色id.数值名。',
  config: {
    label: '数值设置',
    control: obj([
      {
        key: 'character',
        label: '每个角色都有的数值',
        control: {
          kind: 'record',
          keyLabel: '数值名',
          value: obj([
            { key: 'label', label: '显示名', optional: true, hint: '如"好感"；不填显示数值名', control: text() },
            { key: 'min', label: '最小', control: num() },
            { key: 'max', label: '最大', control: num() },
          ]),
          create: () => ({ min: 0, max: 100 }),
        },
      },
      {
        key: 'traits',
        label: '性格维度',
        optional: true,
        hint: '每个角色在 -100 到 100 之间取值，两端各起一个叫法',
        control: {
          kind: 'list',
          itemLabel: '维度',
          item: [
            { key: 'id', label: '标识', control: text() },
            {
              key: 'label',
              label: '名称',
              optional: true,
              control: text(),
              hint: '如“外向程度”；标识保持不变，名称可修改。',
            },
            { key: 'low', label: '低端叫法', control: text(undefined, '如：内向') },
            { key: 'high', label: '高端叫法', control: text(undefined, '如：外向') },
          ],
          create: (_ctx, i) => ({ id: `trait${i + 1}`, low: '', high: '' }),
        },
      },
      {
        key: 'focus',
        label: '模拟时看重的数值',
        optional: true,
        hint: '模拟器"专注某个角色"时尽量提高这些数值',
        control: { kind: 'tags', suggest: statKeys, labels: statLabels },
      },
    ]),
    create: () => ({ character: { affection: { min: 0, max: 100 } } }),
  },
  character: {
    label: '数值',
    control: obj([
      {
        key: 'initial',
        label: '初始数值',
        control: {
          kind: 'record',
          keyLabel: '数值',
          value: num(),
          create: () => 0,
          fixedKeys: statKeys,
          labels: statLabels,
        },
      },
      {
        key: 'traits',
        label: '性格',
        optional: true,
        control: {
          kind: 'record',
          keyLabel: '维度',
          value: num(true, -100),
          create: () => 0,
          fixedKeys: traitIds,
          labels: statLabels,
        },
      },
    ]),
    create: (ctx) => ({
      initial: Object.fromEntries(
        statKeys(ctx).map((k) => [k, Number(asRecord(asRecord(configOf(ctx, 'stats').character)[k]).min ?? 0)]),
      ),
    }),
  },
};

// ---------- 关系阶段 ----------

export const relationsData: Data = {
  label: '关系阶段',
  description: '每个角色和玩家处在一个关系阶段（陌生、朋友、恋人……），满足条件时自动进入下一阶段。',
  config: {
    label: '阶段',
    control: obj([
      { key: 'stages', label: '关系阶段（按先后）', control: { kind: 'tags', placeholder: '如 stranger' } },
      {
        key: 'stageNames',
        label: '阶段的显示名',
        optional: true,
        hint: '如 friend → 朋友；不填显示标识',
        control: { kind: 'record', keyLabel: '阶段', value: text(), create: () => '', fixedKeys: stages },
      },
    ]),
    create: () => ({ stages: ['stranger', 'friend', 'lover'] }),
  },
  character: {
    label: '关系',
    control: obj([
      { key: 'initial', label: '开局时的阶段', control: pick(stages, stageLabels) },
      {
        key: 'thresholds',
        label: '进入各阶段的条件',
        optional: true,
        hint: '条件成立时自动进入这个阶段',
        control: {
          kind: 'record',
          keyLabel: '阶段',
          value: { kind: 'condition' },
          create: () => '',
          keys: stages,
          labels: stageLabels,
        },
      },
    ]),
    create: (ctx) => ({ initial: stages(ctx)[0] ?? 'stranger' }),
  },
};

// ---------- 唯一恋人 ----------

export const exclusiveData: Data = {
  label: '唯一恋人',
  description: '某个关系阶段同一时间只能有一个人，由引擎强制。只有告白节点能进入，只有分手效果能离开。',
  config: {
    label: '规则',
    control: obj([
      { key: 'stage', label: '独占的阶段', control: pick(stages, stageLabels) },
      { key: 'formerStage', label: '分手后进入的阶段', control: pick(stages, stageLabels) },
      {
        key: 'variable',
        label: '条件里表示"当前恋人"的变量名',
        optional: true,
        hint: '默认 partner',
        control: text(undefined, 'partner'),
      },
      {
        key: 'attitudeField',
        label: '角色字段：对你有恋人时的态度',
        optional: true,
        hint: '默认 attitudeTag',
        control: text(undefined, 'attitudeTag'),
      },
    ]),
    create: (ctx) => {
      const s = stages(ctx);
      return { stage: s[2] ?? s[s.length - 1] ?? 'lover', formerStage: s[3] ?? s[1] ?? s[0] ?? 'ex' };
    },
  },
  character: {
    label: '你有了别的恋人时',
    control: obj([
      {
        key: 'caps',
        label: '数值上限',
        optional: true,
        control: {
          kind: 'record',
          keyLabel: '数值',
          value: num(),
          create: () => 50,
          keys: statKeys,
          labels: statLabels,
        },
      },
      {
        key: 'eachPeriod',
        label: '每天结束时的增减',
        optional: true,
        control: {
          kind: 'record',
          keyLabel: '数值',
          value: num(),
          create: () => -1,
          keys: statKeys,
          labels: statLabels,
        },
      },
      { key: 'tag', label: '态度标签', optional: true, hint: '条件里可以用 角色id.态度字段 读到', control: text() },
    ]),
    create: () => ({}),
  },
};

// ---------- 日历与日程 ----------

const planItem: Control = {
  kind: 'variant',
  variants: [
    {
      key: 'events',
      label: '播放事件',
      match: (v) => asRecord(v).events !== undefined,
      create: (ctx) => ({ events: poolGroups(ctx)[0] ?? 'story' }),
      control: obj([
        { key: 'events', label: '事件分组', control: { kind: 'text', suggest: poolGroups, labels: groupLabels } },
      ]),
    },
    {
      key: 'schedule',
      label: '打开日程',
      match: (v) => asRecord(v).schedule === true,
      create: () => ({ schedule: true }),
    },
  ],
};

export const calendarData: Data = {
  label: '日历与日程',
  description: '按天和时段推进；每个时段依次尝试播放事件或打开日程；一天结束时做结算。',
  config: {
    label: '日历',
    control: obj([
      { key: 'slots', label: '一天里的时段（按先后）', control: { kind: 'tags', placeholder: '如 day' } },
      {
        key: 'slotNames',
        label: '时段的显示名',
        optional: true,
        hint: '如 evening → 傍晚；不填显示标识',
        control: { kind: 'record', keyLabel: '时段', value: text(), create: () => '', fixedKeys: slots },
      },
      { key: 'endDay', label: '最后一天', optional: true, hint: '不填则没有天数上限', control: num(true, 1) },
      {
        key: 'plan',
        label: '每个时段依次尝试',
        control: { kind: 'items', itemLabel: '步骤', control: planItem, create: () => ({ schedule: true }), min: 1 },
      },
      { key: 'energy', label: '日程消耗的数值', optional: true, control: text((ctx) => ctx.variables) },
      {
        key: 'activities',
        label: '日程活动',
        optional: true,
        control: {
          kind: 'list',
          itemLabel: '活动',
          item: [
            { key: 'id', label: '标识', control: text() },
            { key: 'name', label: '名称', control: text() },
            { key: 'slots', label: '可以在哪些时段做', control: { kind: 'tags', suggest: slots, labels: slotLabels } },
            {
              key: 'companion',
              label: '同行的人',
              optional: true,
              control: {
                kind: 'select',
                options: (ctx) => [
                  { value: 'any', label: '由玩家挑' },
                  ...ctx.characters.map((c) => ({ value: c.id, label: c.name })),
                ],
              },
            },
            { key: 'available', label: '出现条件', optional: true, control: { kind: 'condition' } },
            { key: 'cost', label: '消耗', optional: true, control: num(false, 0) },
            { key: 'effects', label: '效果', optional: true, control: { kind: 'effects' } },
            {
              key: 'follow',
              label: '做完后可能接着播放的剧情图',
              optional: true,
              control: {
                kind: 'tags',
                suggest: flowIds,
                labels: (ctx) => Object.fromEntries(ctx.flows.map((flow) => [flow.id, flow.title || flow.id])),
              },
            },
          ],
          create: (ctx, i) => ({ id: `activity${i + 1}`, name: '新活动', slots: slots(ctx) }),
        },
      },
      {
        key: 'nightly',
        label: '每天结束时',
        optional: true,
        control: obj([
          {
            key: 'restore',
            label: '恢复',
            optional: true,
            control: {
              kind: 'list',
              itemLabel: '恢复',
              item: [
                { key: 'variable', label: '数值', control: text((ctx) => ctx.variables) },
                { key: 'add', label: '增加', control: num() },
              ],
              create: () => ({ variable: '', add: 1 }),
            },
          },
          {
            key: 'settle',
            label: '角色数值回落',
            optional: true,
            hint: '每晚向目标值回落一半',
            control: {
              kind: 'list',
              itemLabel: '回落',
              item: [
                { key: 'characterVariable', label: '数值', control: text(statKeys) },
                { key: 'toward', label: '目标值', control: num() },
              ],
              create: () => ({ characterVariable: '', toward: 0 }),
            },
          },
        ]),
      },
      { key: 'companionWhen', label: '能邀请同行的条件', optional: true, control: { kind: 'condition' } },
      {
        key: 'maxIdleDays',
        label: '最多连续空闲天数',
        optional: true,
        hint: '超过仍没有可播放的内容时报错，默认 365',
        control: num(true, 1),
      },
    ]),
    create: () => ({ slots: ['day', 'night'], endDay: 7, plan: [{ schedule: true }] }),
  },
};

// ---------- 事件池调度 ----------

const repeat: Control = {
  kind: 'variant',
  variants: [
    { key: 'once', label: '只触发一次', match: (v) => v === 'once', create: () => 'once' },
    { key: 'always', label: '每次都可触发', match: (v) => v === 'always', create: () => 'always' },
    {
      key: 'cooldown',
      label: '隔几天再触发',
      match: (v) => typeof v === 'object' && v !== null,
      create: () => ({ cooldownDays: 1 }),
      control: obj([
        { key: 'cooldownDays', label: '冷却天数', control: num(true, 0) },
        { key: 'max', label: '最多次数', optional: true, control: num(true, 1) },
      ]),
    },
  ],
};

export const poolData: Data = {
  label: '事件池调度',
  description: '剧情图带触发条件、重复规则和权重；日历在某个时段要播放事件时，按级别挑一张。',
  config: {
    label: '事件分类',
    control: obj([
      {
        key: 'groupNames',
        label: '事件分组名称',
        optional: true,
        hint: '如 story → 固定剧情；仅改变显示名称，不改分组标识。',
        control: {
          kind: 'record',
          keyLabel: '分组标识',
          value: text(),
          create: () => '',
          fixedKeys: poolGroups,
          labels: groupLabels,
        },
      },
      {
        key: 'kinds',
        label: '剧情图分类',
        hint: '同一次挑选里级别高的优先；日历的"播放事件"按分组挑',
        control: {
          kind: 'record',
          keyLabel: '分类',
          keys: flowKinds,
          value: obj([
            { key: 'label', label: '显示名', optional: true, hint: '如"主线"；不填显示分类标识', control: text() },
            { key: 'rank', label: '级别', control: num() },
            { key: 'group', label: '分组', control: { kind: 'text', suggest: poolGroups, labels: groupLabels } },
          ]),
          create: () => ({ rank: 1, group: 'story' }),
        },
      },
    ]),
    create: () => ({ kinds: { main: { rank: 1, group: 'story' } } }),
  },
  flow: {
    label: '事件触发',
    description: '这张剧情图作为事件，什么时候可能被挑中。',
    expected: (flow, ctx) => keysOf(configOf(ctx, 'pool').kinds).includes(asText(flow.kind)),
    control: obj([
      {
        key: 'trigger',
        label: '触发',
        optional: true,
        hint: '不填则不会自己触发（只能被跳转或活动带出）',
        control: obj([
          { key: 'slots', label: '时段', control: { kind: 'tags', suggest: slots, labels: slotLabels } },
          {
            key: 'days',
            label: '天数范围',
            optional: true,
            control: obj([
              { key: 'from', label: '从第几天', optional: true, control: num(true, 1) },
              { key: 'to', label: '到第几天', optional: true, control: num(true, 1) },
            ]),
          },
          { key: 'when', label: '条件', optional: true, control: { kind: 'condition' } },
        ]),
      },
      { key: 'repeat', label: '重复', optional: true, hint: '默认只触发一次', control: repeat },
      { key: 'weight', label: '权重', optional: true, hint: '同级别时按权重随机，默认 1', control: num(false, 0) },
    ]),
    create: (ctx) => ({ trigger: { slots: slots(ctx).slice(0, 1) } }),
  },
};

// ---------- 多结局结算 ----------

const ending = (idHint: string): FieldDecl[] => [
  { key: 'id', label: '标识', control: text(undefined, idHint) },
  { key: 'title', label: '名称', control: text() },
  { key: 'when', label: '条件', optional: true, control: { kind: 'condition' } },
];

const orderItem: Control = {
  kind: 'variant',
  variants: [
    {
      key: 'direction',
      label: '按数值排序',
      match: (v) => asRecord(v).direction !== undefined,
      create: () => ({ field: 'affection', direction: 'desc' }),
      control: obj([
        { key: 'field', label: '角色属性', control: text(statKeys) },
        {
          key: 'direction',
          label: '方向',
          control: {
            kind: 'select',
            options: () => [
              { value: 'desc', label: '大的在前' },
              { value: 'asc', label: '小的在前' },
            ],
          },
        },
      ]),
    },
    {
      key: 'ranking',
      label: '按指定顺序',
      match: (v) => asRecord(v).ranking !== undefined,
      create: (ctx) => ({ field: 'stage', ranking: stages(ctx) }),
      control: obj([
        { key: 'field', label: '角色属性', control: text() },
        { key: 'ranking', label: '顺序', control: { kind: 'tags' } },
      ]),
    },
  ],
};

export const endingsData: Data = {
  label: '多结局结算',
  description: '进入终局时给每个角色结算一个结局，再依次播放结局场景；也可以有不属于任何角色的尾声。',
  config: {
    label: '结局设置',
    control: obj([
      {
        key: 'epilogues',
        label: '尾声（不属于任何角色的结局）',
        optional: true,
        hint: '从上到下取第一个条件成立的',
        control: {
          kind: 'list',
          itemLabel: '尾声',
          item: ending('epilogue'),
          create: (_ctx, i) => ({ id: `epilogue${i + 1}`, title: '尾声' }),
        },
      },
      {
        key: 'order',
        label: '结局场景的播放顺序',
        optional: true,
        hint: '依次按这些角色属性排序，最后按角色标识',
        control: {
          kind: 'items',
          itemLabel: '排序',
          control: orderItem,
          create: () => ({ field: 'affection', direction: 'desc' }),
        },
      },
    ]),
    create: () => ({}),
  },
  character: {
    label: '结局',
    description: '从上到下取第一个条件成立的；最后一项不写条件，作为兜底。',
    control: {
      kind: 'list',
      itemLabel: '结局',
      item: ending('ending'),
      create: (_ctx, i) => ({ id: `ending${i + 1}`, title: '结局' }),
      min: 1,
    },
    create: () => [{ id: 'ending1', title: '结局' }],
  },
  flow: {
    label: '结局场景',
    description: '某个结局成立时播放这张剧情图。',
    expected: (flow) => flow.kind === 'ending',
    control: obj([
      {
        key: 'scene',
        label: '对应的结局',
        control: { kind: 'text', suggest: (ctx) => ctx.outcomes, labels: (ctx) => ctx.outcomeNames ?? {} },
      },
    ]),
    create: (ctx) => ({ scene: ctx.outcomes[0] ?? '' }),
  },
};

// ---------- 试玩时的显示 ----------

const who = (ctx: EditorContext, id: string) => (id === 'common' ? '尾声' : characterName(ctx, id));

relationsData.play = {
  commands: {
    relationChange: (c, ctx) => `${characterName(ctx, asText(c.character))}：关系 ${asText(c.from)} → ${asText(c.to)}`,
  },
};

calendarData.play = {
  commands: {
    dayBegin: (c) => `第 ${asText(c.day)} 天`,
    slotBegin: (c) => `时段：${asText(c.slot)}`,
    // 日程由等待显示给出，这里不重复
    openSchedule: () => null,
  },
  pendings: {
    schedule: (p, ctx) => {
      const defs = new Map(
        asList(configOf(ctx, 'calendar').activities).map((a) => [asText(asRecord(a).id), asRecord(a)]),
      );
      const companions = textsOf(p.companions);
      const options = textsOf(p.activities).flatMap((id): PlayOption[] => {
        const a = defs.get(id) ?? {};
        const name = asText(a.name) || id;
        const cost = typeof a.cost === 'number' && a.cost ? `消耗 ${a.cost}` : undefined;
        const base = { ...(cost ? { hint: cost } : {}) };
        const companion = asText(a.companion);
        if (companion === 'any')
          return [
            { label: `${name}（独自）`, action: { t: 'schedule', activity: id }, ...base },
            ...companions.map((c) => ({
              label: `${name}（和${characterName(ctx, c)}）`,
              action: { t: 'schedule' as const, activity: id, companion: c },
              ...base,
            })),
          ];
        const label = companion ? `${name}（和${characterName(ctx, companion)}）` : name;
        return [{ label, action: { t: 'schedule', activity: id }, ...base }];
      });
      return { prompt: '安排这个时段做什么', options };
    },
  },
};

endingsData.play = {
  commands: {
    endingBegin: (c, ctx) => `结局：${who(ctx, asText(c.character))} · ${asText(c.title) || asText(c.ending)}`,
    finaleSummary: (c, ctx) => {
      const parts = Object.entries(asRecord(c.endings)).map(([id, e]) => `${who(ctx, id)} ${asText(e)}`);
      if (c.epilogue) parts.push(`尾声 ${asText(c.epilogue)}`);
      return `结算：${parts.join('，') || '（没有结局）'}`;
    },
  },
};

// ---------- 章节 ----------

export const chaptersData: Data = {
  label: '章节',
  description:
    '章有先后：只能从上一章跳到下一章的开头一节，走完一章在章节菜单里解锁下一章，可从菜单选已解锁的章重玩。章和节在"章与节"里管理。',
  config: {
    label: '规则',
    control: obj([
      {
        key: 'carry',
        label: '进入下一章时',
        optional: true,
        hint: '带过去：前面的选择影响后面各章；清零：每章从初始值开始，各章独立',
        control: {
          kind: 'select',
          options: () => [
            { value: 'keep', label: '数值、开关、看过的剧情都带过去' },
            { value: 'reset', label: '全部清零' },
          ],
        },
      },
    ]),
    create: () => ({ carry: 'keep' }),
  },
  play: {
    commands: {
      chapterEnter: (c) => `—— 进入${asText(c.label)}${c.reset ? '（数值已清零）' : ''} ——`,
      chapterClear: (c) =>
        c.last ? `通关：走完了${asText(c.label)}` : `走完${asText(c.label)}，${asText(c.next)}已解锁`,
    },
  },
};

// ---------- 回溯 ----------

export const rewindData: Data = {
  label: '回溯',
  description:
    '选错了回去重选：走到中途坏结局后可以回到上一个选择；走完一章后可以在这一章的剧情树上跳回走过的选择改选。通关前不能回退的游戏不要启用。',
  config: {
    label: '规则',
    control: obj([
      {
        key: 'jump',
        label: '剧情树上何时可以跳回',
        optional: true,
        hint: '正在玩的这一章，只能在坏结局后回到最近的选择',
        control: {
          kind: 'select',
          options: () => [
            { value: 'chapterCleared', label: '走完这一章后' },
            { value: 'anytime', label: '随时' },
            { value: 'allCleared', label: '全部通关后' },
          ],
        },
      },
      {
        key: 'unexplored',
        label: '没走过的分支',
        optional: true,
        control: {
          kind: 'select',
          options: () => [
            { value: 'lock', label: '显示锁着的"？"' },
            { value: 'text', label: '显示选项文字' },
            { value: 'hide', label: '不显示' },
          ],
        },
      },
    ]),
    create: () => ({ jump: 'chapterCleared', unexplored: 'lock' }),
  },
  node: {
    end: {
      label: '失败后',
      description: '不填时按章自动：不是最后一章的结局（中途坏结局）回到最近的选择，最后一章的结局真正结束。',
      control: {
        kind: 'variant',
        variants: [
          {
            key: 'last',
            label: '回到最近的选择',
            match: (v) => asRecord(v).after === 'last',
            create: () => ({ after: 'last' }),
          },
          {
            key: 'choice',
            label: '回到指定的选择',
            match: (v) => asRecord(v).after === 'choice',
            create: () => ({ after: 'choice', node: '' }),
            control: obj([
              { key: 'node', label: '选项节点的标识', control: text(undefined, '如 ask') },
              { key: 'flow', label: '在哪张剧情图', optional: true, hint: '不填就是这张', control: { kind: 'flow' } },
            ]),
          },
          {
            key: 'end',
            label: '真正结束',
            match: (v) => asRecord(v).after === 'end',
            create: () => ({ after: 'end' }),
          },
        ],
      },
      create: () => ({ after: 'last' }),
    },
  },
  play: {
    commands: {
      endReached: (c) => (c.back ? '坏结局：可以回到选择重来' : null),
    },
  },
};
