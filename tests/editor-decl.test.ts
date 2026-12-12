/** 每个节点类型和效果都有编辑器声明，新建出来的默认内容能通过结构校验 */
import { builtinModule, buildSchemaKit, type Control, type EditorContext, type FieldDecl } from '@studio/kernel';
import { standardModules } from '@studio/modules';
import { describe, expect, it } from 'vitest';

const defs = [builtinModule, ...standardModules];
const { kit, nodes } = buildSchemaKit(defs);
const ctx: EditorContext = {
  characters: [{ id: 'lin', name: '林晚' }],
  flows: [{ id: 'a' }, { id: 'b', title: '第二章' }],
  flowId: 'a',
  assets: [],
  variables: ['lin.affection'],
  outcomes: [],
  configs: { relations: { stages: ['stranger', 'friend'] } },
};
const nodeEditors = new Map(defs.flatMap((d) => Object.entries(d.editor?.nodes ?? {})));
const effectEditors = new Map(defs.flatMap((d) => Object.entries(d.editor?.effects ?? {})));
const getAt = (v: unknown, path: (string | number)[]) =>
  path.reduce<unknown>(
    (o, k) => (o && typeof o === 'object' ? (o as Record<string | number, unknown>)[k] : undefined),
    v,
  );
const lists = (fields: FieldDecl[]) =>
  fields.flatMap((f) =>
    f.control.kind === 'list' ? [[f.key, f.control] as [string, Extract<Control, { kind: 'list' }>]] : [],
  );

describe('编辑器声明', () => {
  it('所有节点类型都有声明', () => {
    expect([...nodes.keys()].filter((t) => !nodeEditors.has(t))).toEqual([]);
    expect([...nodeEditors.keys()].filter((t) => !nodes.has(t))).toEqual([]);
  });

  it('所有效果都有声明', () => {
    const effects = defs.flatMap((d) => Object.keys(d.effects ?? {}));
    expect(effects.filter((e) => !effectEditors.has(e))).toEqual([]);
    expect([...effectEditors.keys()].filter((e) => !effects.includes(e))).toEqual([]);
  });

  it.each([...nodeEditors.keys()])('新建的 %s 节点通过校验，出口都指向"播完本图"', (type) => {
    const editor = nodeEditors.get(type)!;
    const node = editor.create(ctx);
    expect(node.type).toBe(type);
    expect(nodes.get(type)!.safeParse(node).error?.issues).toBeUndefined();
    for (const port of editor.ports(node)) expect(getAt(node, port.path)).toBe('end');
    for (const field of editor.fields) {
      if (!field.optional) expect(node[field.key], field.key).toBeDefined();
    }
    for (const [key, list] of lists(editor.fields)) {
      const items = node[key] as unknown[];
      const grown = { ...node, [key]: [...items, list.create(ctx, items.length)] };
      expect(nodes.get(type)!.safeParse(grown).success).toBe(true);
      expect(editor.ports(grown).length).toBeGreaterThan(editor.ports(node).length);
    }
    editor.summary?.(node, ctx);
  });

  it.each([...effectEditors.keys()])('新建的 %s 效果通过校验', (key) => {
    const spec = effectEditors.get(key)!.create(ctx);
    expect(kit.effect.safeParse({ [key]: spec }).error?.issues).toBeUndefined();
    expect(effectEditors.get(key)!.summary?.(spec as Record<string, unknown>, ctx)).toBeTruthy();
  });

  it.each(standardModules.map((d) => d.id))('模块 %s 的配置、角色数据、剧情图数据的默认值通过校验', (id) => {
    const def = standardModules.find((d) => d.id === id)!;
    const editor = def.editor;
    expect(editor?.label, '模块要有名称').toBeTruthy();
    // 先用各模块的默认配置填好上下文，角色数据等会参照配置
    const configs = Object.fromEntries(standardModules.map((d) => [d.id, d.editor?.config?.create(ctx)]));
    const full: EditorContext = { ...ctx, configs, outcomes: ['lin_good'] };
    for (const slot of ['config', 'character', 'flow'] as const) {
      const schema = def[slot]?.(kit);
      const data = editor?.[slot];
      expect(!!data, `${slot}：有结构就要有编辑声明`).toBe(!!schema);
      if (schema && data) expect(schema.safeParse(data.create(full)).error?.issues, slot).toBeUndefined();
    }
  });

  it('写到一半的节点不会让出口和摘要出错', () => {
    for (const editor of nodeEditors.values()) {
      for (const broken of [{}, { options: 'x', cases: 3, steps: null }]) {
        expect(() => editor.ports(broken)).not.toThrow();
        expect(() => editor.summary?.(broken, ctx)).not.toThrow();
      }
    }
  });
});
