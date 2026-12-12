/**
 * 结构解析：按启用的模块拼出 schema，逐项解析工程数据。
 * 纯函数；文件与行号由调用方通过 RawItem.locate 提供。
 * 解析失败的条目会被跳过，其余照常解析，便于一次看到所有问题。
 */
import type { z } from 'zod';
import { builtinModule } from './builtin.ts';
import type { ModuleDef } from './module.ts';
import { orderModules } from './project.ts';
import {
  AssetSchema,
  CharacterSchema,
  FlowSchema,
  ManifestSchema,
  NodeExtSchema,
  NodeMetaSchema,
  exactlyOneKey,
  stepSchema,
  type Asset,
  type Character,
  type Flow,
  type GameNode,
  type ProjectBundle,
  type SchemaKit,
} from './schema.ts';
import type { Issue, Location, Locator } from './validate.ts';

export type Path = (string | number)[];

export interface RawItem {
  value: unknown;
  locate?(path: Path): Location | undefined;
}

export interface RawProject {
  manifest: RawItem;
  /** 模块 id → 配置；没有配置文件的模块可以不给 */
  configs: Record<string, RawItem>;
  characters: RawItem[];
  flows: RawItem[];
  assets: RawItem[];
}

export interface ParseResult {
  /** 清单无法解析或模块无法启用时为 null */
  bundle: ProjectBundle | null;
  issues: Issue[];
  locate: Locator;
}

interface ZodLikeIssue {
  code: string;
  path: Path;
  message: string;
  expected?: unknown;
  received?: unknown;
  keys?: string[];
  options?: unknown[];
}

const getAt = (v: unknown, path: Path): unknown =>
  path.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string | number, unknown>)[k] : undefined), v);

function describe(i: ZodLikeIssue, item: unknown): string {
  const actual = i.received ?? getAt(item, i.path);
  const at = i.path.length
    ? `${i.path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${p}`)).join('').replace(/^\./, '')}：`
    : '';
  switch (i.code) {
    case 'invalid_type':
      return i.received === 'undefined'
        ? `${at}缺少必填字段`
        : `${at}类型错误，应为 ${String(i.expected)}，实际为 ${String(i.received)}`;
    case 'unrecognized_keys':
      return `${at}不认识的字段 ${(i.keys ?? []).join(', ')}`;
    case 'invalid_enum_value':
      return `${at}取值应为 ${(i.options ?? []).join(' / ')}，实际为 ${String(actual)}`;
    default:
      return `${at}${i.message}`;
  }
}

export function buildSchemaKit(defs: readonly ModuleDef[]): { kit: SchemaKit; nodes: Map<string, z.ZodTypeAny> } {
  const effects: z.ZodRawShape = {};
  for (const d of defs) Object.assign(effects, d.effects ?? {});
  const effect = exactlyOneKey('效果', effects);
  const kit: SchemaKit = { effect, step: stepSchema(effect) };
  const nodes = new Map<string, z.ZodTypeAny>();
  for (const d of defs) for (const [type, s] of Object.entries(d.nodes?.(kit) ?? {})) nodes.set(type, s);
  return { kit, nodes };
}

export function parseProject(raw: RawProject, registry: readonly ModuleDef[]): ParseResult {
  const issues: Issue[] = [];
  const locations = new Map<string, Location>();
  const locate: Locator = (kind, id) => locations.get(`${kind}:${id}`);

  const parse = <T>(schema: z.ZodTypeAny, item: RawItem, value: unknown, base: Path, where: string): T | null => {
    const r = schema.safeParse(value);
    if (r.success) return r.data as T;
    for (const zi of r.error.issues as unknown as ZodLikeIssue[]) {
      const loc = item.locate?.([...base, ...zi.path]);
      issues.push({ severity: 'error', where, message: describe(zi, value), ...(loc ? { loc } : {}) });
    }
    return null;
  };
  const remember = (kind: string, id: unknown, item: RawItem) => {
    const loc = item.locate?.([]);
    if (typeof id === 'string' && loc) locations.set(`${kind}:${id}`, loc);
  };
  const fail = (where: string, message: string, item?: RawItem) => {
    const loc = item?.locate?.([]);
    issues.push({ severity: 'error', where, message, ...(loc ? { loc } : {}) });
  };

  const manifest = parse<ProjectBundle['manifest']>(ManifestSchema, raw.manifest, raw.manifest.value, [], 'project');
  if (!manifest) return { bundle: null, issues, locate };
  remember('project', 'project', raw.manifest);

  let defs: ModuleDef[];
  try {
    defs = [builtinModule, ...orderModules(manifest.modules, registry)];
  } catch (e) {
    fail('project', (e as Error).message, raw.manifest);
    return { bundle: null, issues, locate };
  }
  const { kit, nodes } = buildSchemaKit(defs);
  const defById = new Map(defs.map((d) => [d.id, d]));

  const configs: Record<string, unknown> = {};
  for (const [id, item] of Object.entries(raw.configs)) {
    if (!defById.get(id)?.config) fail(`模块 ${id}`, '没有启用这个模块，或它不接受配置', item);
  }
  for (const def of defs) {
    if (!def.config) continue;
    const item = raw.configs[def.id] ?? { value: {} };
    remember('module', def.id, item);
    const value = parse<unknown>(def.config(kit), item, item.value ?? {}, [], `模块 ${def.id}`);
    if (value !== null) configs[def.id] = value;
    for (const [kind, field] of Object.entries(def.index ?? {})) {
      const entries = (item.value as Record<string, unknown> | null | undefined)?.[field];
      if (!Array.isArray(entries)) continue;
      entries.forEach((e, i) => {
        const id = (e as { id?: unknown } | null)?.id;
        const loc = item.locate?.([field, i]);
        if (typeof id === 'string' && loc) locations.set(`${kind}:${id}`, loc);
      });
    }
  }

  /** 解析各模块挂在条目上的扩展数据 */
  const parseExt = (ext: Record<string, unknown>, slot: 'character' | 'flow', item: RawItem, where: string): boolean => {
    let ok = true;
    for (const [id, value] of Object.entries(ext)) {
      const schema = defById.get(id)?.[slot]?.(kit);
      if (!schema) {
        fail(where, `ext.${id}：没有启用这个模块，或它不接受这里的数据`, item);
        ok = false;
        continue;
      }
      const parsed = parse<unknown>(schema, item, value, ['ext', id], where);
      if (parsed === null) ok = false;
      else ext[id] = parsed;
    }
    return ok;
  };

  /** 节点的 ext：返回 undefined 表示没有，null 表示有错 */
  const parseNodeExt = (
    ext: unknown,
    type: string,
    item: RawItem,
    base: Path,
    where: string,
  ): Record<string, unknown> | undefined | null => {
    if (ext === undefined) return undefined;
    const record = parse<Record<string, unknown>>(NodeExtSchema, item, ext, [...base, 'ext'], where);
    if (!record) return null;
    const out: Record<string, unknown> = {};
    let ok = true;
    for (const [id, value] of Object.entries(record)) {
      const schema = defById.get(id)?.node?.(kit)[type];
      if (!schema) {
        const loc = item.locate?.([...base, 'ext', id]);
        issues.push({
          severity: 'error',
          where,
          message: `ext.${id}：没有启用这个模块，或它不接受 ${type} 节点上的数据`,
          ...(loc ? { loc } : {}),
        });
        ok = false;
        continue;
      }
      const parsed = parse<unknown>(schema, item, value, [...base, 'ext', id], where);
      if (parsed === null) ok = false;
      else out[id] = parsed;
    }
    return ok ? out : null;
  };

  const list = <T extends { id: string }>(items: RawItem[], kind: string, label: string, one: (item: RawItem, where: string) => T | null): T[] =>
    items.flatMap((item) => {
      const id = (item.value as { id?: unknown } | null)?.id;
      remember(kind, id, item);
      const v = one(item, `${label}${typeof id === 'string' ? ` ${id}` : ''}`);
      return v ? [v] : [];
    });

  const characters = list<Character>(raw.characters, 'character', '角色', (item, where) => {
    const c = parse<Character>(CharacterSchema, item, item.value, [], where);
    return c && parseExt(c.ext, 'character', item, where) ? c : null;
  });

  const flows = list<Flow>(raw.flows, 'flow', '剧情图', (item, where) => {
    const f = parse<Flow>(FlowSchema, item, item.value, [], where);
    if (!f) return null;
    let ok = parseExt(f.ext, 'flow', item, where);
    for (const [nid, node] of Object.entries(f.nodes)) {
      const schema = nodes.get(node.type);
      if (!schema) {
        const loc = item.locate?.(['nodes', nid, 'type']);
        issues.push({
          severity: 'error',
          where,
          message: `nodes.${nid}：type 应为 ${[...nodes.keys()].join(' / ')}，实际为 ${node.type}`,
          ...(loc ? { loc } : {}),
        });
        ok = false;
        continue;
      }
      const { title, note, ext, ...body } = node as Record<string, unknown>;
      const path: Path = ['nodes', nid];
      const nodeWhere = `${where} / 节点 ${nid}`;
      const meta = parse<{ title?: string; note?: string }>(NodeMetaSchema, item, { title, note }, path, nodeWhere);
      const parsed = parse<GameNode>(schema, item, body, path, nodeWhere);
      const nodeExt = parseNodeExt(ext, node.type, item, path, nodeWhere);
      if (meta === null || parsed === null || nodeExt === null) {
        ok = false;
        continue;
      }
      f.nodes[nid] = {
        ...parsed,
        ...(meta.title !== undefined ? { title: meta.title } : {}),
        ...(meta.note !== undefined ? { note: meta.note } : {}),
        ...(nodeExt ? { ext: nodeExt } : {}),
      };
    }
    return ok ? f : null;
  });

  const assets = list<Asset>(raw.assets, 'asset', '素材', (item, where) => parse<Asset>(AssetSchema, item, item.value, [], where));

  return { bundle: { manifest, configs, characters, flows, assets }, issues, locate };
}
