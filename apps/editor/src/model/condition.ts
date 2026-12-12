/**
 * 句子式条件：把条件表达式拆成一行一行的句子（"林晚的信任达到 30""从第 6 天起"），改完再拼回表达式。
 * 存盘的仍是原来的表达式写法，内核不变。拼不成句子的部分保留原样（raw），界面上显示翻译好的说法。
 * 结构：最外层一组（全部满足 / 任一满足），里面可以再嵌一层分组。
 */
import { parseExpr, type ExprNode } from '@studio/kernel';
import type { Names } from './names.ts';

export type CmpOp = '>=' | '<=' | '>' | '<' | '==' | '!=';
type Lit = string | number | boolean;

export type Row =
  /** 数值：角色数值（lin.trust）、角色自己的数值（trust）或全局变量（player.energy） */
  | { t: 'stat'; path: string[]; op: CmpOp; value: number }
  /** 天数 */
  | { t: 'day'; op: '>=' | '<=' | '=='; value: number }
  /** 唯一恋人：value 为 'none' 或角色 id */
  | { t: 'partner'; op: '==' | '!='; value: string }
  /** 关系阶段：path 为 ['lin','stage'] 或角色自己的 ['stage'] */
  | { t: 'stage'; path: string[]; op: '==' | '!='; value: string }
  | { t: 'seen'; flow: string; seen: boolean }
  /** 开关：who 为 '' 是全局开关；value 为 true 时写作 flag('x') / !flag('x') */
  | { t: 'flag'; who: string; name: string; op: '==' | '!='; value: Lit }
  | { t: 'raw'; node: ExprNode };

export interface Group {
  all: boolean;
  items: Item[];
}
export type Item = Row | Group;
export const isGroup = (i: Item): i is Group => 'items' in i;

// ---------- 表达式 → 行 ----------

const flatten = (node: ExprNode, op: '&&' | '||'): ExprNode[] =>
  node.k === 'bin' && node.op === op ? [...flatten(node.l, op), ...flatten(node.r, op)] : [node];

const isLogic = (n: ExprNode, op: '&&' | '||') => n.k === 'bin' && n.op === op;

/** 解析失败（写法有错）返回 null；空条件或 true 是空的"全部满足" */
export function parseCondition(src: string | undefined, names: Names): Group | null {
  const text = (src ?? '').trim();
  if (!text || text === 'true') return { all: true, items: [] };
  let ast: ExprNode;
  try {
    ast = parseExpr(text);
  } catch {
    return null;
  }
  const all = !isLogic(ast, '||');
  const op = all ? '&&' : '||';
  const inner = all ? '||' : '&&';
  return {
    all,
    items: flatten(ast, op).map((n) =>
      isLogic(n, inner) ? { all: !all, items: flatten(n, inner).map((m) => rowOf(m, names)) } : rowOf(n, names),
    ),
  };
}

const varPath = (n: ExprNode): string[] | null => (n.k === 'var' ? n.path : null);
const lit = (n: ExprNode): Lit | null => (n.k === 'num' || n.k === 'str' || n.k === 'bool' ? n.v : null);
const callArg = (n: ExprNode, name: string): { owner: string; arg: string } | null => {
  if (n.k !== 'call' || n.args.length !== 1 || n.args[0]?.k !== 'str') return null;
  const arg = n.args[0].v;
  if (n.path.length === 1 && n.path[0] === name) return { owner: '', arg };
  if (n.path.length === 2 && n.path[1] === name) return { owner: n.path[0] ?? '', arg };
  return null;
};

export function rowOf(node: ExprNode, names: Names): Row {
  const raw: Row = { t: 'raw', node };
  // 单独一个函数：flag('x')、seen('x')，以及前面加 !
  const flagCall = (n: ExprNode) => callArg(n, 'flag');
  const seenCall = (n: ExprNode) => {
    const c = callArg(n, 'seen');
    return c && !c.owner ? c.arg : null;
  };
  if (node.k === 'not') {
    const f = flagCall(node.e);
    if (f) return { t: 'flag', who: f.owner, name: f.arg, op: '!=', value: true };
    const s = seenCall(node.e);
    if (s) return { t: 'seen', flow: s, seen: false };
    return raw;
  }
  const f = flagCall(node);
  if (f) return { t: 'flag', who: f.owner, name: f.arg, op: '==', value: true };
  const s = seenCall(node);
  if (s) return { t: 'seen', flow: s, seen: true };
  if (node.k !== 'bin' || node.op === '&&' || node.op === '||') return raw;

  const { op, l, r } = node;
  const value = lit(r);
  if (value === null) return raw;
  const path = varPath(l);
  const eqOp = op === '==' || op === '!=' ? op : null;

  if (path) {
    if (path.length === 1 && path[0] === 'day' && typeof value === 'number') {
      if (op === '>=' || op === '<=' || op === '==') return { t: 'day', op, value };
      if (op === '>') return { t: 'day', op: '>=', value: value + 1 };
      if (op === '<') return { t: 'day', op: '<=', value: value - 1 };
      return raw;
    }
    if (names.partnerVar && path.length === 1 && path[0] === names.partnerVar && typeof value === 'string' && eqOp) {
      return { t: 'partner', op: eqOp, value };
    }
    if (path[path.length - 1] === 'stage' && path.length <= 2 && typeof value === 'string' && eqOp) {
      return { t: 'stage', path, op: eqOp, value };
    }
    if (typeof value === 'number') return { t: 'stat', path, op, value };
    return raw;
  }
  const fc = flagCall(l);
  if (fc && eqOp) return { t: 'flag', who: fc.owner, name: fc.arg, op: eqOp, value };
  const sc = seenCall(l);
  if (sc && typeof value === 'number') {
    if ((op === '==' && value === 0) || (op === '<' && value === 1) || (op === '<=' && value === 0)) {
      return { t: 'seen', flow: sc, seen: false };
    }
    if ((op === '>=' && value === 1) || (op === '>' && value === 0) || (op === '!=' && value === 0)) {
      return { t: 'seen', flow: sc, seen: true };
    }
  }
  return raw;
}

// ---------- 行 → 表达式 ----------

const num = (v: number): ExprNode => (v < 0 ? { k: 'neg', e: { k: 'num', v: -v } } : { k: 'num', v });
const litNode = (v: Lit): ExprNode =>
  typeof v === 'number' ? num(v) : typeof v === 'string' ? { k: 'str', v } : { k: 'bool', v };
const call = (path: string[], arg: string): ExprNode => ({ k: 'call', path, args: [{ k: 'str', v: arg }] });

export function rowNode(row: Row, names: Names): ExprNode {
  switch (row.t) {
    case 'raw':
      return row.node;
    case 'stat':
      return { k: 'bin', op: row.op, l: { k: 'var', path: row.path }, r: num(row.value) };
    case 'day':
      return { k: 'bin', op: row.op, l: { k: 'var', path: ['day'] }, r: num(row.value) };
    case 'partner':
      return {
        k: 'bin',
        op: row.op,
        l: { k: 'var', path: [names.partnerVar ?? 'partner'] },
        r: { k: 'str', v: row.value },
      };
    case 'stage':
      return { k: 'bin', op: row.op, l: { k: 'var', path: row.path }, r: { k: 'str', v: row.value } };
    case 'seen': {
      const c = call(['seen'], row.flow);
      return row.seen ? { k: 'bin', op: '>=', l: c, r: num(1) } : { k: 'bin', op: '==', l: c, r: num(0) };
    }
    case 'flag': {
      const c = call(row.who ? [row.who, 'flag'] : ['flag'], row.name);
      if (row.value === true) return row.op === '==' ? c : { k: 'not', e: c };
      return { k: 'bin', op: row.op, l: c, r: litNode(row.value) };
    }
  }
}

function groupNode(g: Group, names: Names): ExprNode | null {
  const parts = g.items
    .map((i) => (isGroup(i) ? groupNode(i, names) : rowNode(i, names)))
    .filter((n): n is ExprNode => n !== null);
  if (!parts.length) return null;
  const op = g.all ? '&&' : '||';
  return parts.reduce((l, r) => ({ k: 'bin', op, l, r }));
}

/** 拼回表达式；空的组返回 ''（由调用方决定写成 true 还是不写） */
export function serializeCondition(g: Group, names: Names): string {
  const node = groupNode(g, names);
  return node ? printExpr(node) : '';
}

const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4 };

const quote = (s: string) => (s.includes("'") ? `"${s}"` : `'${s}'`);

/** 表达式 → 文字，只在需要时加括号 */
export function printExpr(n: ExprNode, outer = 0): string {
  switch (n.k) {
    case 'num':
      return String(n.v);
    case 'str':
      return quote(n.v);
    case 'bool':
      return String(n.v);
    case 'var':
      return n.path.join('.');
    case 'call':
      return `${n.path.join('.')}(${n.args.map((a) => printExpr(a)).join(', ')})`;
    case 'not':
      return `!${printExpr(n.e, 5)}`;
    case 'neg':
      return `-${printExpr(n.e, 5)}`;
    case 'bin': {
      const p = PREC[n.op] ?? 0;
      const text = `${printExpr(n.l, p)} ${n.op} ${printExpr(n.r, p + 1)}`;
      return p < outer ? `(${text})` : text;
    }
  }
}

// ---------- 翻译成一句话 ----------

const OP_WORDS: Record<CmpOp, string> = {
  '>=': '达到',
  '>': '高于',
  '<=': '不超过',
  '<': '低于',
  '==': '等于',
  '!=': '不等于',
};

function litText(v: Lit, names: Names): string {
  if (typeof v === 'string') return names.character(v) !== v ? names.character(v) : `"${v}"`;
  if (typeof v === 'boolean') return v ? '是' : '否';
  return String(v);
}

function whoOf(path: readonly string[], owner: string | undefined, names: Names): string {
  const who = path.length === 2 ? (path[0] ?? '') : (owner ?? '');
  return who && who !== 'common' ? names.character(who) : '这个角色';
}

/** 一行的说法 */
export function rowText(row: Row, names: Names, owner?: string): string {
  switch (row.t) {
    case 'raw':
      return describe(row.node, names, owner);
    case 'stat':
      return `${names.path(row.path, owner)}${OP_WORDS[row.op]} ${row.value}`;
    case 'day':
      return row.op === '>='
        ? `从第 ${row.value} 天起`
        : row.op === '<='
          ? `第 ${row.value} 天及以前`
          : `第 ${row.value} 天`;
    case 'partner':
      if (row.value === 'none') return row.op === '==' ? `没有${names.partnerWord}` : `有${names.partnerWord}`;
      return `${names.partnerWord}${row.op === '==' ? '是' : '不是'}${names.character(row.value)}`;
    case 'stage':
      return `${whoOf(row.path, owner, names)}${row.op === '==' ? '处在' : '不在'}「${names.stage(row.value)}」阶段`;
    case 'seen':
      return `${row.seen ? '看过' : '没看过'}《${names.flow(row.flow)}》`;
    case 'flag': {
      const where = row.who ? `${names.character(row.who)}的开关` : '开关';
      if (row.value === true)
        return `${where}「${names.flag(row.name, row.who)}」${row.op === '==' ? '已打开' : '没打开'}`;
      return `${where}「${names.flag(row.name, row.who)}」${row.op === '==' ? '是' : '不是'} ${litText(row.value, names)}`;
    }
  }
}

/** 任意表达式的说法；认不出的部分照原样写出 */
export function describe(node: ExprNode, names: Names, owner?: string): string {
  if (node.k === 'bool') return node.v ? '总是' : '从不';
  if (node.k === 'bin' && (node.op === '&&' || node.op === '||')) {
    const op = node.op;
    const other = op === '&&' ? '||' : '&&';
    return flatten(node, op)
      .map((n) => (isLogic(n, other) ? `（${describe(n, names, owner)}）` : describe(n, names, owner)))
      .join(op === '&&' ? '，并且' : '，或者');
  }
  if (node.k === 'call' && node.path.length === 1 && node.path[0] === 'chance' && node.args[0]?.k === 'num') {
    return `${node.args[0].v}% 的机会`;
  }
  const row = rowOf(node, names);
  if (row.t !== 'raw') return rowText(row, names, owner);
  if (node.k === 'not') return `不满足（${describe(node.e, names, owner)}）`;
  if (node.k === 'bin') {
    const path = varPath(node.l);
    const v = lit(node.r);
    if (path && v !== null) return `${names.path(path, owner)}${OP_WORDS[node.op as CmpOp]} ${litText(v, names)}`;
  }
  return printExpr(node);
}

/** 整个条件的说法；写法有错时返回 null */
export function conditionText(src: string | undefined, names: Names, owner?: string): string | null {
  const text = (src ?? '').trim();
  if (!text || text === 'true') return '总是';
  try {
    return describe(parseExpr(text), names, owner);
  } catch {
    return null;
  }
}
