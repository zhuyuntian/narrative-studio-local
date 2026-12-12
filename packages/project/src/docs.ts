/**
 * 按文档读写工程文件夹（编辑器用）。每份文档带修订号（文件内容的摘要），
 * 保存时核对修订号，文件在编辑器外被改过就拒绝，不静默覆盖。
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Issue } from '@studio/kernel';
import { LineCounter, parseDocument, stringify } from 'yaml';
import { compareDocPaths, docKind, filesFromDocs, type DocEntry, type ProjectFiles } from './files.ts';


export const docRevision = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

function walk(root: string, folder: string, pattern: RegExp): string[] {
  const dir = join(root, folder);
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(root, `${folder}/${name}`, pattern));
    else if (pattern.test(name)) out.push(`${folder}/${name}`);
  }
  return out;
}

/** 工程里全部可编辑文档的相对路径（按读取顺序） */
export function listDocPaths(dir: string): string[] {
  const top = ['project.yaml', 'assets.yaml'].filter((f) => existsSync(join(dir, f)));
  const yaml = /\.ya?ml$/i;
  const found = [
    ...top,
    ...walk(dir, 'modules', yaml),
    ...walk(dir, 'characters', yaml),
    ...walk(dir, 'flows', yaml),
    ...walk(dir, 'layout', /\.json$/i),
  ];
  return found.filter((p) => docKind(p) !== null).sort(compareDocPaths);
}

export function readDoc(dir: string, path: string, issues: Issue[]): DocEntry {
  const text = readFileSync(join(dir, path), 'utf8');
  const revision = docRevision(text);
  const broken = (message: string, line?: number): DocEntry => {
    issues.push({ severity: 'error', where: path, message, loc: { file: path, ...(line ? { line } : {}) } });
    return { revision, broken: true };
  };
  if (path.endsWith('.json')) {
    try {
      return { revision, value: JSON.parse(text) as unknown };
    } catch (e) {
      return broken(`JSON 语法错误：${(e as Error).message}`);
    }
  }
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: true });
  const err = doc.errors[0];
  if (err) return broken(`YAML 语法错误：${err.message.split('\n')[0]}`, err.linePos?.[0]?.line);
  return { revision, value: doc.toJS() as unknown };
}

export function readProjectDocs(dir: string): { docs: Record<string, DocEntry>; issues: Issue[] } {
  const issues: Issue[] = [];
  const docs: Record<string, DocEntry> = {};
  for (const path of listDocPaths(dir)) docs[path] = readDoc(dir, path, issues);
  return { docs, issues };
}

/** 读成工程数据（写坏的文件跳过，问题照常报告） */
export function readProjectFiles(dir: string): { files: ProjectFiles; issues: Issue[] } {
  const { docs, issues } = readProjectDocs(dir);
  const values = Object.fromEntries(Object.entries(docs).flatMap(([p, d]) => (d.broken ? [] : [[p, d.value]])));
  const built = filesFromDocs(values);
  return { files: built.files, issues: [...issues, ...built.issues] };
}

export function serializeDoc(path: string, value: unknown): string {
  return path.endsWith('.json') ? `${JSON.stringify(value, null, 2)}\n` : stringify(value, { lineWidth: 0 });
}

/** 解析出工程内的绝对路径；不是可编辑文档或越界时返回 null */
export function docPath(dir: string, path: string): string | null {
  if (!docKind(path)) return null;
  const root = resolve(dir);
  const abs = resolve(root, ...path.split('/'));
  return abs.startsWith(root + sep) ? abs : null;
}

/** 先写临时文件再改名，写到一半断电也不会留下半个文件 */
export function writeFileAtomic(abs: string, text: string): void {
  mkdirSync(dirname(abs), { recursive: true });
  const temp = `${abs}.tmp-${randomBytes(4).toString('hex')}`;
  writeFileSync(temp, text, 'utf8');
  renameSync(temp, abs);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 回收站里本次删除用的文件夹：.trash/<日期-时间-随机>/ */
export function trashFolder(dir: string, now = new Date()): string {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return join(resolve(dir), '.trash', `${stamp}-${randomBytes(2).toString('hex')}`);
}

/** 把工程里的一个文件移进回收站，保留相对路径 */
export function moveToTrash(dir: string, abs: string): string {
  const target = join(trashFolder(dir), relative(resolve(dir), abs));
  mkdirSync(dirname(target), { recursive: true });
  renameSync(abs, target);
  return target;
}
