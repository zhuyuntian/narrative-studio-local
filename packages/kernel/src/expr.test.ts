import { describe, expect, it } from 'vitest';
import { ExprSyntaxError, exprRefs, parseExpr } from './expr.ts';

describe('条件表达式解析', () => {
  it('&& 优先于 ||', () => {
    expect(parseExpr('a || b && c')).toEqual({
      k: 'bin',
      op: '||',
      l: { k: 'var', path: ['a'] },
      r: { k: 'bin', op: '&&', l: { k: 'var', path: ['b'] }, r: { k: 'var', path: ['c'] } },
    });
  });

  it('比较优先于逻辑运算，括号可改变顺序', () => {
    const ast = parseExpr("(lin.affection >= 40 || day > 3) && girlfriend != 'su'");
    expect(ast.k === 'bin' && ast.op).toBe('&&');
  });

  it('解析带路径的函数调用、取反、负数与字符串', () => {
    expect(parseExpr("!lin.flag('saw')")).toEqual({
      k: 'not',
      e: { k: 'call', path: ['lin', 'flag'], args: [{ k: 'str', v: 'saw' }] },
    });
    expect(parseExpr('mood > -15')).toMatchObject({ r: { k: 'neg', e: { k: 'num', v: 15 } } });
    expect(parseExpr('"双引号"')).toEqual({ k: 'str', v: '双引号' });
    expect(parseExpr('true')).toEqual({ k: 'bool', v: true });
  });

  it('收集变量与函数引用', () => {
    const refs = exprRefs(parseExpr("su.trait.rational >= 0 && seen('x') == 0"));
    expect(refs.vars).toEqual([['su', 'trait', 'rational']]);
    expect(refs.calls.map((c) => c.path.join('.'))).toEqual(['seen']);
  });

  it.each([
    ['a = 1', '=='],
    ['a & b', '&&'],
    ["'未结束", '引号'],
    ['a b', '多余'],
    ['(a', ')'],
    ['a &&', '不完整'],
  ])('语法错误 %s 给出可读提示', (src, hint) => {
    expect(() => parseExpr(src)).toThrow(ExprSyntaxError);
    expect(() => parseExpr(src)).toThrow(new RegExp(hint.replace(/[()]/g, '\\$&')));
  });
});
