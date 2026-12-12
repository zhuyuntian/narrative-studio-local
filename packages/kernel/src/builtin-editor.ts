/** 内核节点与效果在编辑器里的声明 */
import {
  asList,
  asRecord,
  asText,
  characterName,
  flowName,
  otherFlow,
  stepSummary,
  type EditorContext,
  type FieldDecl,
  type ModuleEditor,
  type PortDecl,
} from './editor.ts';

const next = (label = '下一步'): FieldDecl => ({ key: 'next', label, control: { kind: 'port' } });
const single = (node: Record<string, unknown>): PortDecl[] =>
  node.next === undefined ? [] : [{ path: ['next'], label: '下一步' }];
const firstVariable = (ctx: EditorContext) => ctx.variables[0] ?? 'player.value';
const SUMMARY_LINES = 4;
const DEFAULT_SECONDS = 8;

/** 限时选择：秒数（工程默认或自定），超时后当作选某一项或走单独的出口 */
const timedField: FieldDecl = {
  key: 'timed',
  label: '限时',
  optional: true,
  hint: '打开后选项出现时开始倒计时，时间到了按"超时后"走',
  control: {
    kind: 'variant',
    emptyLabel: '不限时',
    variants: [
      { key: 'default', label: '限时（用工程默认秒数）', match: (v) => v === true, create: () => true },
      {
        key: 'seconds',
        label: '限时（自定秒数）',
        match: (v) => typeof v === 'number',
        create: (ctx) => ctx.choiceSeconds ?? DEFAULT_SECONDS,
        control: { kind: 'number', min: 1 },
      },
    ],
  },
};
const timeoutField: FieldDecl = {
  key: 'timeout',
  label: '超时后',
  optional: true,
  control: {
    kind: 'variant',
    emptyLabel: '（还没设置）',
    variants: [
      {
        key: 'option',
        label: '当作选了某一项',
        match: (v) => asRecord(v).option !== undefined,
        create: () => ({ option: 1 }),
        control: {
          kind: 'object',
          fields: [
            { key: 'option', label: '当作选第几项（从 1 数）', control: { kind: 'number', integer: true, min: 1 } },
            {
              key: 'next',
              label: '这一项不可选时走',
              control: { kind: 'port' },
              optional: true,
              hint: '这一项有出现条件时要接上',
            },
          ],
        },
      },
      {
        key: 'exit',
        label: '走单独的超时出口',
        match: (v) => typeof v === 'object' && v !== null && asRecord(v).option === undefined,
        create: () => ({ next: 'end' }),
        control: { kind: 'object', fields: [{ key: 'next', label: '超时出口', control: { kind: 'port' } }] },
      },
    ],
  },
};

/** 卡片上的限时说明 */
const timedSummary = (node: Record<string, unknown>, ctx: EditorContext): string[] => {
  const t = node.timed;
  if (t === undefined) return [];
  const seconds = t === true ? (ctx.choiceSeconds ?? DEFAULT_SECONDS) : Number(t);
  const timeout = asRecord(node.timeout);
  const after =
    timeout.option !== undefined
      ? `超时当作选第 ${String(timeout.option)} 项`
      : timeout.next !== undefined
        ? '超时走单独出口'
        : '超时后怎么走还没设';
  return [`⏱ 限时 ${seconds} 秒 · ${after}`];
};

const scriptSummary = (steps: unknown, ctx: EditorContext): string[] => {
  const list = asList(steps);
  const lines = list.slice(0, SUMMARY_LINES).map((s) => stepSummary(s, ctx));
  return list.length > SUMMARY_LINES ? [...lines, `……共 ${list.length} 步`] : lines;
};

const effectsField = (optional = false): FieldDecl => ({
  key: 'effects',
  label: '效果',
  control: { kind: 'effects' },
  optional,
});
const targetValue: FieldDecl[] = [
  {
    key: 'target',
    label: '变量',
    control: { kind: 'text', suggest: (ctx) => ctx.variables, labels: (ctx) => ctx.variableNames ?? {} },
  },
  { key: 'value', label: '数值', control: { kind: 'number' } },
];

export const builtinEditor: ModuleEditor = {
  nodes: {
    scene: {
      label: '场景',
      group: 'story',
      description: '台词、旁白、画面和声音，按剧本方式连续输入',
      fields: [{ key: 'steps', label: '内容', control: { kind: 'script' } }, next()],
      ports: single,
      create: () => ({ type: 'scene', steps: [{ narration: '' }], next: 'end' }),
      summary: (node, ctx) => scriptSummary(node.steps, ctx),
    },
    choice: {
      label: '选项',
      group: 'story',
      description: '玩家从几个选项里选一个，每个选项可带条件和效果',
      fields: [
        { key: 'prompt', label: '提示语', control: { kind: 'text' }, optional: true },
        {
          key: 'video',
          label: '进入时先播的视频',
          control: { kind: 'asset', types: ['video'] },
          optional: true,
          hint: '选项在视频播放中（按下面的秒数）或播完时出现',
        },
        {
          key: 'appearAt',
          label: '在视频第几秒出现选项',
          control: { kind: 'number', min: 0 },
          optional: true,
          hint: '不填则视频播完时出现；选项出现后视频继续播',
        },
        { key: 'idleVideo', label: '等待时循环的视频', control: { kind: 'asset', types: ['video'] }, optional: true },
        {
          key: 'options',
          label: '选项',
          control: {
            kind: 'list',
            itemLabel: '选项',
            min: 1,
            create: (_ctx, i) => ({ text: `选项${i + 1}`, next: 'end' }),
            item: [
              { key: 'text', label: '文字', control: { kind: 'text' } },
              {
                key: 'when',
                label: '出现条件',
                control: { kind: 'condition' },
                optional: true,
                hint: '不填则总是出现',
              },
              effectsField(true),
              next('去向'),
            ],
          },
        },
        timedField,
        timeoutField,
      ],
      ports: (node) => [
        ...asList(node.options).map((o, i) => ({
          path: ['options', i, 'next'],
          label: asText(asRecord(o).text) || `选项${i + 1}`,
        })),
        ...(typeof asRecord(node.timeout).next === 'string' ? [{ path: ['timeout', 'next'], label: '超时' }] : []),
      ],
      create: () => ({
        type: 'choice',
        options: [
          { text: '选项1', next: 'end' },
          { text: '选项2', next: 'end' },
        ],
      }),
      summary: (node, ctx) => [...(node.prompt ? [asText(node.prompt)] : []), ...timedSummary(node, ctx)],
    },
    effect: {
      label: '效果',
      group: 'logic',
      description: '改变数值、开关或关系，不显示给玩家',
      fields: [effectsField(), next()],
      ports: single,
      create: (ctx) => ({ type: 'effect', effects: [{ add: { target: firstVariable(ctx), value: 1 } }], next: 'end' }),
    },
    branch: {
      label: '条件分支',
      group: 'logic',
      description: '按条件自动走向不同的节点，从上到下取第一个成立的',
      fields: [
        {
          key: 'cases',
          label: '分支',
          control: {
            kind: 'list',
            itemLabel: '分支',
            min: 1,
            create: () => ({ when: 'true', next: 'end' }),
            item: [{ key: 'when', label: '条件', control: { kind: 'condition' } }, next('去向')],
          },
        },
        { key: 'else', label: '都不成立时', control: { kind: 'port' } },
      ],
      ports: (node) => [
        ...asList(node.cases).map((c, i) => ({
          path: ['cases', i, 'next'],
          label: asText(asRecord(c).when) || `分支${i + 1}`,
        })),
        ...(node.else === undefined ? [] : [{ path: ['else'], label: '否则' }]),
      ],
      create: () => ({ type: 'branch', cases: [{ when: 'true', next: 'end' }], else: 'end' }),
    },
    end: {
      label: '结束',
      group: 'flow',
      description: '整局结束，进入结局（可锁定某个结局，如中途坏结局）',
      fields: [
        {
          key: 'ending',
          label: '锁定结局',
          control: { kind: 'text', suggest: (ctx) => ctx.outcomes, labels: (ctx) => ctx.outcomeNames ?? {} },
          optional: true,
          hint: '不填则按结局条件结算',
        },
        { key: 'steps', label: '结束前的内容', control: { kind: 'script' }, optional: true },
      ],
      ports: () => [],
      create: () => ({ type: 'end' }),
      summary: (node, ctx) => [
        ...(node.ending ? [`锁定结局：${asText(node.ending)}`] : []),
        ...scriptSummary(node.steps, ctx),
      ],
    },
    jump: {
      label: '跳转',
      group: 'flow',
      description: '进入另一张剧情图的开头，不再回来',
      fields: [{ key: 'to', label: '目标剧情图', control: { kind: 'flow' } }],
      ports: () => [],
      create: (ctx) => ({ type: 'jump', to: otherFlow(ctx) }),
      summary: (node, ctx) => [`→ ${flowName(ctx, asText(node.to))}`],
      target: (node) => asText(node.to) || undefined,
    },
    call: {
      label: '调用',
      group: 'flow',
      description: '播放另一张剧情图，播完回到这里继续',
      fields: [{ key: 'flow', label: '调用的剧情图', control: { kind: 'flow' } }, next('播完后')],
      ports: (node) => (node.next === undefined ? [] : [{ path: ['next'], label: '播完后' }]),
      create: (ctx) => ({ type: 'call', flow: otherFlow(ctx), next: 'end' }),
      summary: (node, ctx) => [`↪ ${flowName(ctx, asText(node.flow))}`],
      target: (node) => asText(node.flow) || undefined,
    },
  },
  effects: {
    add: {
      label: '增减数值',
      fields: targetValue,
      create: (ctx) => ({ target: firstVariable(ctx), value: 1 }),
      summary: (s) => {
        const v = Number(s.value);
        return `${asText(s.target)} ${v >= 0 ? '+' : ''}${asText(s.value)}`;
      },
    },
    set: {
      label: '设定数值',
      fields: targetValue,
      create: (ctx) => ({ target: firstVariable(ctx), value: 0 }),
      summary: (s) => `${asText(s.target)} = ${asText(s.value)}`,
    },
    flag: {
      label: '记下开关',
      fields: [
        {
          key: 'name',
          label: '开关标识',
          control: {
            kind: 'text',
            suggest: (ctx) => Object.keys(ctx.flagNames ?? {}),
            labels: (ctx) => ctx.flagNames ?? {},
          },
          hint: '角色专属写成 角色id.开关标识；显示名称在工程设置里修改。',
        },
        { key: 'value', label: '值', control: { kind: 'scalar' } },
      ],
      create: () => ({ name: 'mark', value: true }),
      summary: (s, ctx) => {
        const name = asText(s.name);
        const dot = name.indexOf('.');
        const label = dot > 0 ? `${characterName(ctx, name.slice(0, dot))}.${name.slice(dot + 1)}` : name;
        return `${label} = ${asText(s.value)}`;
      },
    },
  },
};
