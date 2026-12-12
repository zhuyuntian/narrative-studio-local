/**
 * 引擎运行用的工程：启用模块、建好索引、表达式预解析。只读。
 */
import { builtinModule } from './builtin.ts';
import { ContentError } from './errors.ts';
import { parseExpr, type ExprNode } from './expr.ts';
import type {
  CharacterField,
  Closer,
  EffectBehavior,
  GlobalValue,
  ModuleDef,
  ModuleHooks,
  NodeBehavior,
  VariableDecl,
} from './module.ts';
import type { Run } from './run.ts';
import type { Character, Flow, ProjectBundle } from './schema.ts';
import type { PendingKind } from './types.ts';

export interface ActiveModule {
  id: string;
  hooks: ModuleHooks;
}

export interface Project {
  bundle: ProjectBundle;
  characters: Character[];
  characterById: Map<string, Character>;
  flows: Flow[];
  flowById: Map<string, Flow>;
  assetIds: Set<string>;
  variables: Map<string, VariableDecl>;
  /** 角色变量去掉角色前缀后的名字，如 affection、trait.extrovert */
  characterVariables: Set<string>;
  /** 内核在前，其余按依赖顺序 */
  modules: ActiveModule[];
  nodes: Map<string, NodeBehavior>;
  effects: Map<string, EffectBehavior>;
  globals: Map<string, GlobalValue>;
  fields: Map<string, CharacterField>;
  pendingHandlers: Map<PendingKind, NonNullable<NonNullable<ModuleHooks['pending']>[PendingKind]>>;
  origins: Map<string, (run: Run) => void>;
  driver: NonNullable<ModuleHooks['idle']> | null;
  clock: NonNullable<ModuleHooks['clock']> | null;
  closer: Closer | null;
  expr(src: string): ExprNode;
  /** 取得某个模块的接口 */
  service<T extends object>(moduleId: string): T | undefined;
}

function indexById<T extends { id: string }>(items: T[], kind: string): Map<string, T> {
  const m = new Map<string, T>();
  for (const it of items) {
    if (m.has(it.id)) throw new ContentError(`${kind} id 重复：${it.id}`);
    m.set(it.id, it);
  }
  return m;
}

/** 按依赖排序；同层保持工程里列出的顺序 */
export function orderModules(ids: readonly string[], registry: readonly ModuleDef[]): ModuleDef[] {
  const defs = new Map(registry.map((d) => [d.id, d]));
  const enabled = new Set(ids);
  const done = new Set<string>();
  const visiting = new Set<string>();
  const out: ModuleDef[] = [];
  const visit = (id: string): void => {
    if (done.has(id)) return;
    const def = defs.get(id);
    if (!def) throw new ContentError(`未知模块：${id}`);
    if (visiting.has(id)) throw new ContentError(`模块依赖成环：${id}`);
    visiting.add(id);
    for (const dep of def.requires ?? []) {
      if (!enabled.has(dep)) throw new ContentError(`模块 ${id} 需要同时启用模块 ${dep}`);
      visit(dep);
    }
    visiting.delete(id);
    done.add(id);
    out.push(def);
  };
  ids.forEach(visit);
  return out;
}

function claim<K, V>(map: Map<K, V>, key: K, value: V, what: string, owner: string): void {
  if (map.has(key)) throw new ContentError(`模块 ${owner} 重复定义了${what}：${String(key)}`);
  map.set(key, value);
}

export function compileProject(bundle: ProjectBundle, registry: readonly ModuleDef[]): Project {
  const cache = new Map<string, ExprNode>();
  const characterById = indexById(bundle.characters, '角色');
  const modules: ActiveModule[] = [];
  const services = new Map<string, object>();

  const project: Project = {
    bundle,
    characters: bundle.characters,
    characterById,
    flows: bundle.flows,
    flowById: indexById(bundle.flows, '剧情图'),
    assetIds: new Set(bundle.assets.map((a) => a.id)),
    variables: new Map(),
    characterVariables: new Set(),
    modules,
    nodes: new Map(),
    effects: new Map(),
    globals: new Map(),
    fields: new Map(),
    pendingHandlers: new Map(),
    origins: new Map(),
    driver: null,
    clock: null,
    closer: null,
    expr(src) {
      let ast = cache.get(src);
      if (!ast) {
        try {
          ast = parseExpr(src);
        } catch (e) {
          throw new ContentError(`条件表达式错误 "${src}"：${(e as Error).message}`);
        }
        cache.set(src, ast);
      }
      return ast;
    },
    service<T extends object>(id: string) {
      return services.get(id) as T | undefined;
    },
  };

  const declare = (v: VariableDecl, owner: string) => {
    claim(project.variables, v.key, v, '变量', owner);
    const dot = v.key.indexOf('.');
    if (dot > 0 && characterById.has(v.key.slice(0, dot))) project.characterVariables.add(v.key.slice(dot + 1));
  };
  for (const [key, v] of Object.entries(bundle.manifest.variables)) declare({ key, ...v }, 'project');

  for (const def of [builtinModule, ...orderModules(bundle.manifest.modules, registry)]) {
    const hooks = def.setup({
      config: bundle.configs[def.id],
      manifest: bundle.manifest,
      characters: bundle.characters,
      flows: bundle.flows,
      assets: bundle.assets,
      use<T extends object>(id: string): T {
        if (!def.requires?.includes(id)) throw new ContentError(`模块 ${def.id} 未声明依赖 ${id}`);
        const s = services.get(id);
        if (!s) throw new ContentError(`模块 ${id} 没有提供接口`);
        return s as T;
      },
      lookup<T extends object>(id: string) {
        return services.get(id) as T | undefined;
      },
    });
    modules.push({ id: def.id, hooks });
    if (hooks.service) services.set(def.id, hooks.service);
    hooks.variables?.forEach((v) => declare(v, def.id));
    for (const [k, v] of Object.entries(hooks.nodes ?? {})) claim(project.nodes, k, v, '节点类型', def.id);
    for (const [k, v] of Object.entries(hooks.effects ?? {})) claim(project.effects, k, v, '效果', def.id);
    for (const [k, v] of Object.entries(hooks.globals ?? {})) claim(project.globals, k, v, '条件变量', def.id);
    for (const [k, v] of Object.entries(hooks.fields ?? {})) claim(project.fields, k, v, '角色字段', def.id);
    for (const [k, v] of Object.entries(hooks.origins ?? {})) claim(project.origins, k, v, '流程来源', def.id);
    for (const [k, v] of Object.entries(hooks.pending ?? {})) {
      if (v) claim(project.pendingHandlers, k as PendingKind, v, '等待类型', def.id);
    }
    for (const key of ['idle', 'clock', 'closer'] as const) {
      if (!hooks[key]) continue;
      const slot = key === 'idle' ? 'driver' : key;
      if (project[slot]) throw new ContentError(`模块 ${def.id}：${key} 只能由一个模块提供`);
      Object.assign(project, { [slot]: hooks[key] });
    }
  }
  return project;
}
