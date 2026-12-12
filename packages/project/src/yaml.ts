/** 读 YAML：保留行号，让解析与校验问题能指回文件 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Issue, Path, RawItem } from '@studio/kernel';
import { LineCounter, parseDocument } from 'yaml';

export interface YamlFile {
  rel: string;
  data: unknown;
  /** 以文件中某个位置为根的解析条目 */
  item(base: Path): RawItem;
}

export function readYaml(abs: string, root: string, issues: Issue[]): YamlFile | null {
  const rel = relative(root, abs).replace(/\\/g, '/');
  const lc = new LineCounter();
  const doc = parseDocument(readFileSync(abs, 'utf8'), { lineCounter: lc, prettyErrors: false });
  for (const err of doc.errors) {
    const line = err.linePos?.[0]?.line;
    issues.push({
      severity: 'error',
      where: rel,
      message: `YAML 语法错误：${err.message.split('\n')[0]}`,
      loc: { file: rel, ...(line ? { line } : {}) },
    });
  }
  if (doc.errors.length) return null;
  const lineOf = (path: Path): number | undefined => {
    for (let n = path.length; n >= 0; n--) {
      const node = doc.getIn(path.slice(0, n), true) as { range?: [number, number, number] } | undefined;
      if (node && typeof node === 'object' && node.range) return lc.linePos(node.range[0]).line;
    }
    return undefined;
  };
  const data: unknown = doc.toJS();
  const at = (path: Path): unknown =>
    path.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string | number, unknown>)[k] : undefined), data);
  return {
    rel,
    data,
    item: (base) => ({
      value: at(base),
      locate: (path) => {
        const line = lineOf([...base, ...path]);
        return { file: rel, ...(line ? { line } : {}) };
      },
    }),
  };
}

/** 目录下全部 YAML，按名称排序，子目录递归（顺序决定剧情图的先后，影响随机抽取） */
export function listYaml(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listYaml(p));
    else if (/\.ya?ml$/.test(name)) out.push(p);
  }
  return out;
}
