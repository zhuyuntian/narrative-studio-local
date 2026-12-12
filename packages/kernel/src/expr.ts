/**
 * 受限条件表达式：解析为 AST，禁止 eval。语法见 docs/CONTENT_SPEC.md §6。
 *
 *   expr    := or
 *   or      := and ('||' and)*
 *   and     := eq ('&&' eq)*
 *   eq      := cmp (('=='|'!=') cmp)*
 *   cmp     := unary (('<'|'<='|'>'|'>=') unary)*
 *   unary   := ('!'|'-') unary | primary
 *   primary := number | string | true | false | path | path '(' args ')' | '(' expr ')'
 *   path    := ident ('.' ident)*
 */

export type BinaryOp = '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=';

export type ExprNode =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'var'; path: string[] }
  | { k: 'call'; path: string[]; args: ExprNode[] }
  | { k: 'not'; e: ExprNode }
  | { k: 'neg'; e: ExprNode }
  | { k: 'bin'; op: BinaryOp; l: ExprNode; r: ExprNode };

export class ExprSyntaxError extends Error {
  readonly pos: number;
  constructor(message: string, pos: number) {
    super(message);
    this.name = 'ExprSyntaxError';
    this.pos = pos;
  }
}

type Token =
  | { t: 'num'; v: number; pos: number }
  | { t: 'str'; v: string; pos: number }
  | { t: 'id'; v: string; pos: number }
  | { t: 'op'; v: string; pos: number }
  | { t: 'eof'; pos: number };

const OPS = ['||', '&&', '==', '!=', '<=', '>=', '<', '>', '!', '-', '(', ')', ',', '.'];

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(src.slice(i));
      const text = m?.[0] ?? ch;
      out.push({ t: 'num', v: Number(text), pos: i });
      i += text.length;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = src.indexOf(ch, i + 1);
      if (end < 0) throw new ExprSyntaxError('字符串缺少结束引号', i);
      out.push({ t: 'str', v: src.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      const text = m?.[0] ?? ch;
      out.push({ t: 'id', v: text, pos: i });
      i += text.length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) {
      const hint = ch === '=' ? '（比较请用 ==）' : ch === '&' || ch === '|' ? '（请用 && 或 ||）' : '';
      throw new ExprSyntaxError(`无法识别的字符 "${ch}"${hint}`, i);
    }
    out.push({ t: 'op', v: op, pos: i });
    i += op.length;
  }
  out.push({ t: 'eof', pos: src.length });
  return out;
}

export function parseExpr(src: string): ExprNode {
  const toks = tokenize(src);
  let p = 0;
  const peek = (): Token => toks[p] ?? { t: 'eof', pos: src.length };
  const isOp = (v: string) => {
    const t = peek();
    return t.t === 'op' && t.v === v;
  };
  const expectOp = (v: string) => {
    if (!isOp(v)) throw new ExprSyntaxError(`此处应为 "${v}"`, peek().pos);
    p++;
  };

  const binLevel = (ops: BinaryOp[], next: () => ExprNode) => (): ExprNode => {
    let l = next();
    for (;;) {
      const t = peek();
      if (t.t === 'op' && (ops as string[]).includes(t.v)) {
        p++;
        l = { k: 'bin', op: t.v as BinaryOp, l, r: next() };
      } else return l;
    }
  };

  const primary = (): ExprNode => {
    const t = peek();
    if (t.t === 'num') {
      p++;
      return { k: 'num', v: t.v };
    }
    if (t.t === 'str') {
      p++;
      return { k: 'str', v: t.v };
    }
    if (t.t === 'op' && t.v === '(') {
      p++;
      const e = or();
      expectOp(')');
      return e;
    }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') {
        p++;
        return { k: 'bool', v: t.v === 'true' };
      }
      const path = [t.v];
      p++;
      while (isOp('.')) {
        p++;
        const n = peek();
        if (n.t !== 'id') throw new ExprSyntaxError('"." 后面应为名称', n.pos);
        path.push(n.v);
        p++;
      }
      if (isOp('(')) {
        p++;
        const args: ExprNode[] = [];
        if (!isOp(')')) {
          args.push(or());
          while (isOp(',')) {
            p++;
            args.push(or());
          }
        }
        expectOp(')');
        return { k: 'call', path, args };
      }
      return { k: 'var', path };
    }
    throw new ExprSyntaxError(t.t === 'eof' ? '表达式不完整' : '此处不应出现该符号', t.pos);
  };

  const unary = (): ExprNode => {
    if (isOp('!')) {
      p++;
      return { k: 'not', e: unary() };
    }
    if (isOp('-')) {
      p++;
      return { k: 'neg', e: unary() };
    }
    return primary();
  };

  const cmp = binLevel(['<', '<=', '>', '>='], unary);
  const eq = binLevel(['==', '!='], cmp);
  const and = binLevel(['&&'], eq);
  const or = binLevel(['||'], and);

  const ast = or();
  if (peek().t !== 'eof') throw new ExprSyntaxError('表达式后面有多余内容', peek().pos);
  return ast;
}

/** 收集表达式里引用到的变量与函数，用于静态校验 */
export function exprRefs(ast: ExprNode): { vars: string[][]; calls: { path: string[]; args: ExprNode[] }[] } {
  const vars: string[][] = [];
  const calls: { path: string[]; args: ExprNode[] }[] = [];
  const walk = (n: ExprNode): void => {
    switch (n.k) {
      case 'var':
        vars.push(n.path);
        return;
      case 'call':
        calls.push({ path: n.path, args: n.args });
        n.args.forEach(walk);
        return;
      case 'not':
      case 'neg':
        walk(n.e);
        return;
      case 'bin':
        walk(n.l);
        walk(n.r);
        return;
      case 'num':
      case 'str':
      case 'bool':
        return;
    }
  };
  walk(ast);
  return { vars, calls };
}
