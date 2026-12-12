import { ContentError } from './errors.ts';
import type { ExprNode } from './expr.ts';
import { nextFloat } from './rng.ts';
import type { Run } from './run.ts';
import { COMMON_OWNER, type Scalar } from './types.ts';

export interface EvalContext {
  /** chance() 会推进随机游标：run.state 是可变草稿 */
  run: Run;
  /** 角色自己的条件里可以直接写 affection、stage …，指向这个角色 */
  self?: string | undefined;
}

const isCharacterMember = (run: Run, name: string) =>
  run.project.fields.has(name) || run.project.characterVariables.has(name);

function characterMember(run: Run, id: string, rest: string[]): Scalar {
  const name = rest.join('.');
  const field = rest.length === 1 ? run.project.fields.get(name) : undefined;
  if (field) return field.get(run, id);
  if (run.project.variables.has(`${id}.${name}`)) return run.read(`${id}.${name}`);
  throw new ContentError(`未知的角色属性：${id}.${name}`);
}

function resolveVar(ctx: EvalContext, path: string[]): Scalar {
  const { run } = ctx;
  const [head, ...rest] = path;
  if (head === undefined) throw new ContentError('空变量');
  const self = ctx.self && ctx.self !== COMMON_OWNER && run.project.characterById.has(ctx.self) ? ctx.self : undefined;
  if (rest.length === 0) {
    const global = run.project.globals.get(head);
    if (global) return global.get(run);
    if (self && isCharacterMember(run, head)) return characterMember(run, self, path);
  }
  const joined = path.join('.');
  if (self && rest.length > 0 && run.project.characterVariables.has(joined)) return characterMember(run, self, path);
  if (run.project.characterById.has(head) && rest.length > 0) return characterMember(run, head, rest);
  if (run.project.variables.has(joined)) return run.read(joined);
  throw new ContentError(`未知变量：${joined}`);
}

function callFn(ctx: EvalContext, path: string[], args: Scalar[]): Scalar {
  const { run } = ctx;
  const name = path.join('.');
  const str = (i: number) => {
    const a = args[i];
    if (typeof a !== 'string') throw new ContentError(`${name}() 的第 ${i + 1} 个参数应为字符串`);
    return a;
  };
  if (path.length === 1) {
    switch (path[0]) {
      case 'flag':
        return run.state.flags['']?.[str(0)] ?? false;
      case 'seen':
        return run.state.visits[str(0)]?.count ?? 0;
      case 'chance': {
        const pct = args[0];
        if (typeof pct !== 'number') throw new ContentError('chance() 的参数应为数字');
        return nextFloat(run.state.rng) * 100 < pct;
      }
    }
  }
  const owner = path[0];
  if (path.length === 2 && path[1] === 'flag' && owner && run.project.characterById.has(owner)) {
    return run.state.flags[owner]?.[str(0)] ?? false;
  }
  throw new ContentError(`未知函数：${name}()`);
}

const truthy = (v: Scalar): boolean => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : v !== '');
const toNum = (v: Scalar): number | null => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : null);

export function evaluate(ast: ExprNode, ctx: EvalContext): Scalar {
  switch (ast.k) {
    case 'num':
    case 'str':
    case 'bool':
      return ast.v;
    case 'var':
      return resolveVar(ctx, ast.path);
    case 'call':
      return callFn(
        ctx,
        ast.path,
        ast.args.map((a) => evaluate(a, ctx)),
      );
    case 'not':
      return !truthy(evaluate(ast.e, ctx));
    case 'neg': {
      const n = toNum(evaluate(ast.e, ctx));
      if (n === null) throw new ContentError('负号只能用于数字');
      return -n;
    }
    case 'bin': {
      if (ast.op === '&&') return truthy(evaluate(ast.l, ctx)) && truthy(evaluate(ast.r, ctx));
      if (ast.op === '||') return truthy(evaluate(ast.l, ctx)) || truthy(evaluate(ast.r, ctx));
      const l = evaluate(ast.l, ctx);
      const r = evaluate(ast.r, ctx);
      if (ast.op === '==') return l === r;
      if (ast.op === '!=') return l !== r;
      const ln = toNum(l);
      const rn = toNum(r);
      if (ln === null || rn === null) return false;
      switch (ast.op) {
        case '<':
          return ln < rn;
        case '<=':
          return ln <= rn;
        case '>':
          return ln > rn;
        case '>=':
          return ln >= rn;
      }
    }
  }
}

/** 求值并转为布尔；没写条件视为成立 */
export function testCondition(src: string | undefined, ctx: EvalContext): boolean {
  if (src === undefined) return true;
  return truthy(evaluate(ctx.run.project.expr(src), ctx));
}
