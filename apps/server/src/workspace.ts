/** 工作区：每个子文件夹是一个工程。所有磁盘读写都限制在这个目录内 */
import { randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, extname } from 'node:path';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { exportProject, inspectExportReadiness } from '@studio/exporter';
import { ID_PATTERN } from '@studio/kernel';
import type { ExportBundle } from '@studio/runtime';
import {
  createFromTemplate,
  docPath,
  docRevision,
  loadProject,
  moveToTrash,
  readProjectDocs,
  readProjectFiles,
  serializeDoc,
  trashFolder,
  writeFileAtomic,
  writeProject,
} from '@studio/project';
import { importableSegments } from '@studio/project/files';
import type {
  CreateRequest,
  ExportHistoryItem,
  ExportRequest,
  ExportResult,
  MediaFile,
  ProjectDetail,
  ProjectExportState,
  ProjectSummary,
  Saved,
} from './contract.ts';
import { HttpError } from './errors.ts';

export const MAX_IMPORT_FILE = 1024 * 1024 * 1024;
export const MAX_MEDIA_FILE = MAX_IMPORT_FILE;

/** 素材文件的类型（扩展名与 importableSegments 认识的一致） */
const MEDIA_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

/** 把请求体写到 target，超过 limit 时报错；先写临时文件，写完再改名 */
async function receive(
  body: Readable,
  target: string,
  limit: number,
  name: string,
  beforeReplace?: () => void,
): Promise<void> {
  mkdirSync(dirname(target), { recursive: true });
  let size = 0;
  const meter = new Transform({
    transform(chunk: Uint8Array, _encoding, done) {
      size += chunk.length;
      done(size > limit ? new HttpError(413, `文件太大：${name}`) : null, chunk);
    },
  });
  const temp = `${target}.${randomBytes(4).toString('hex')}.part`;
  try {
    await pipeline(body, meter, createWriteStream(temp));
    beforeReplace?.();
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}

const IMPORT_PREFIX = '.import-';
const IMPORT_ID = /^[a-f0-9]{16}$/;
const isRealDirectory = (path: string) => existsSync(path) && lstatSync(path).isDirectory();

export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  /** 文件夹名只允许小写字母、数字、下划线，因此无法跳出工作区 */
  private pathOf(dir: string): string {
    if (!ID_PATTERN.test(dir)) throw new HttpError(400, '文件夹名只能用小写字母、数字、下划线');
    return join(this.root, dir);
  }

  private existing(dir: string): string {
    const path = this.pathOf(dir);
    if (!isRealDirectory(path) || !existsSync(join(path, 'project.yaml')))
      throw new HttpError(404, `没有这个工程：${dir}`);
    return path;
  }

  private freeName(wanted: string): string {
    let name = wanted;
    for (let i = 2; existsSync(this.pathOf(name)); i++) name = `${wanted}_${i}`;
    return name;
  }

  list(): ProjectSummary[] {
    return readdirSync(this.root)
      .filter(
        (d) =>
          ID_PATTERN.test(d) && existsSync(join(this.root, d, 'project.yaml')) && isRealDirectory(join(this.root, d)),
      )
      .sort()
      .map((dir) => this.summary(dir));
  }

  private summary(dir: string): ProjectSummary {
    const path = join(this.root, dir);
    const { files } = readProjectFiles(path);
    const manifest = (files.manifest ?? {}) as {
      name?: unknown;
      modules?: unknown;
      chapters?: unknown;
      terms?: unknown;
    };
    const terms = (manifest.terms ?? {}) as { chapter?: unknown; section?: unknown };
    let issues;
    try {
      issues = loadProject(path).issues;
    } catch (e) {
      issues = [{ severity: 'error' as const, where: dir, message: (e as Error).message }];
    }
    return {
      dir,
      name: typeof manifest.name === 'string' ? manifest.name : dir,
      modules: Array.isArray(manifest.modules)
        ? manifest.modules.filter((m): m is string => typeof m === 'string')
        : [],
      flows: files.flows.reduce((n, f) => n + f.values.length, 0),
      chapters: Array.isArray(manifest.chapters) ? manifest.chapters.length : 0,
      terms: {
        chapter: typeof terms.chapter === 'string' && terms.chapter ? terms.chapter : '章',
        section: typeof terms.section === 'string' && terms.section ? terms.section : '节',
      },
      characters: files.characters.length,
      errors: issues.filter((i) => i.severity === 'error').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
    };
  }

  read(dir: string): ProjectDetail {
    const path = this.existing(dir);
    return { dir, path, ...readProjectDocs(path), media: this.mediaList(dir) };
  }

  // ---------- 素材文件（media/ 下） ----------

  /** media/ 下的一个文件；路径不合规时报错 */
  private media(dir: string, rel: string): { root: string; abs: string; type: string } {
    const root = this.existing(dir);
    const segments = importableSegments(rel);
    if (!segments || segments[0] !== 'media' || segments.length < 2) throw new HttpError(400, `不是素材文件：${rel}`);
    const abs = resolve(root, ...segments);
    if (!abs.startsWith(join(root, 'media') + sep)) throw new HttpError(400, `路径越界：${rel}`);
    return { root, abs, type: MEDIA_TYPES[extname(abs).toLowerCase()] ?? 'application/octet-stream' };
  }

  mediaList(dir: string): MediaFile[] {
    const root = this.existing(dir);
    const out: MediaFile[] = [];
    const walk = (abs: string, rel: string) => {
      if (!isRealDirectory(abs)) return;
      for (const name of readdirSync(abs).sort()) {
        const childAbs = join(abs, name);
        const childRel = `${rel}/${name}`;
        const stat = lstatSync(childAbs);
        if (stat.isDirectory()) walk(childAbs, childRel);
        else if (stat.isFile() && importableSegments(childRel)) out.push({ path: childRel, size: stat.size });
      }
    };
    walk(join(root, 'media'), 'media');
    return out;
  }

  /** 导入素材：已有同名文件时拒绝；force 时旧文件移进 .trash/ 再换上新的 */
  async saveMedia(dir: string, rel: string, body: Readable, force = false, limit = MAX_MEDIA_FILE): Promise<MediaFile> {
    const { root, abs } = this.media(dir, rel);
    if (!force && existsSync(abs)) throw new HttpError(409, `${rel} 已经存在`, 'conflict');
    await receive(body, abs, limit, rel, () => {
      if (existsSync(abs)) moveToTrash(root, abs);
    });
    return { path: rel, size: lstatSync(abs).size };
  }

  /** 读素材文件（给预览用）；不存在或不是普通文件时 404 */
  openMedia(dir: string, rel: string): { abs: string; size: number; type: string } {
    const { abs, type } = this.media(dir, rel);
    if (!existsSync(abs) || !lstatSync(abs).isFile()) throw new HttpError(404, `没有这个文件：${rel}`);
    return { abs, size: lstatSync(abs).size, type };
  }

  /** 移进工程里的 .trash/；文件已经不在时视为成功 */
  deleteMedia(dir: string, rel: string): void {
    const { root, abs } = this.media(dir, rel);
    if (existsSync(abs) && lstatSync(abs).isFile()) moveToTrash(root, abs);
  }

  // ---------- 按文档保存 ----------

  private doc(dir: string, rel: string): { root: string; abs: string } {
    const root = this.existing(dir);
    const abs = docPath(root, rel);
    if (!abs) throw new HttpError(400, `不能写这个文件：${rel}`);
    return { root, abs };
  }

  private static revisionOf(abs: string): string | null {
    return existsSync(abs) ? docRevision(readFileSync(abs, 'utf8')) : null;
  }

  /** base 与磁盘上的修订号不一致时拒绝（除非 force）；新建文件时 base 为 null */
  saveDoc(dir: string, rel: string, value: unknown, base: string | null, force = false): Saved {
    const { abs } = this.doc(dir, rel);
    const current = Workspace.revisionOf(abs);
    if (!force && current !== base) {
      const message =
        base === null
          ? `${rel} 已经存在`
          : current === null
            ? `${rel} 已在编辑器外被删除`
            : `${rel} 已在编辑器外被修改`;
      throw new HttpError(409, message, 'conflict');
    }
    const text = serializeDoc(rel, value);
    writeFileAtomic(abs, text);
    return { revision: docRevision(text) };
  }

  /** 移进工程里的 .trash/；文件已经不在时视为成功 */
  deleteDoc(dir: string, rel: string, base: string | null, force = false): void {
    const { root, abs } = this.doc(dir, rel);
    const current = Workspace.revisionOf(abs);
    if (current === null) return;
    if (!force && current !== base) throw new HttpError(409, `${rel} 已在编辑器外被修改`, 'conflict');
    moveToTrash(root, abs);
  }

  /** 把从文件里删掉的一部分存进回收站 */
  keepInTrash(dir: string, rel: string, value: unknown): void {
    const { root } = this.doc(dir, rel);
    writeFileAtomic(join(trashFolder(root), ...rel.split('/')), serializeDoc(rel, value));
  }

  create(request: CreateRequest): string {
    const name = request.name.trim();
    if (!name) throw new HttpError(400, '请填写工程名称');
    const dir = request.dir?.trim() || this.freeName(`game_${randomBytes(3).toString('hex')}`);
    const path = this.pathOf(dir);
    if (existsSync(path)) throw new HttpError(409, `文件夹 ${dir} 已经存在`);
    let files;
    try {
      files = createFromTemplate(request.template, {
        id: dir,
        name,
        ...(request.screen ? { screen: request.screen } : {}),
      });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    writeProject(path, files);
    return dir;
  }

  /** 删除工程：整个文件夹移进工作区的 .trash/（不真删，可以从那里找回）；返回移到哪里（相对工作区） */
  remove(dir: string): string {
    const path = this.existing(dir);
    const target = join(trashFolder(this.root), dir);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(path, target);
    return target
      .slice(this.root.length + 1)
      .split(sep)
      .join('/');
  }

  // ---------- 导入：先收进暂存文件夹，完成时再改名 ----------

  private staging(importId: string): string {
    if (!IMPORT_ID.test(importId)) throw new HttpError(400, '导入编号无效');
    const path = join(this.root, IMPORT_PREFIX + importId);
    if (!isRealDirectory(path)) throw new HttpError(404, '这次导入已经结束或不存在');
    return path;
  }

  startImport(): string {
    const id = randomBytes(8).toString('hex');
    mkdirSync(join(this.root, IMPORT_PREFIX + id));
    return id;
  }

  async addImportFile(importId: string, relative: string, body: Readable, limit = MAX_IMPORT_FILE): Promise<void> {
    const base = this.staging(importId);
    const segments = importableSegments(relative);
    if (!segments) throw new HttpError(400, `不接收这个文件：${relative}`);
    const target = resolve(base, ...segments);
    if (!target.startsWith(base + sep)) throw new HttpError(400, `路径越界：${relative}`);
    await receive(body, target, limit, relative);
  }

  finishImport(importId: string, wanted?: string): string {
    const base = this.staging(importId);
    if (!existsSync(join(base, 'project.yaml'))) {
      this.cancelImport(importId);
      throw new HttpError(400, '选中的文件夹里没有 project.yaml，不是工程文件夹');
    }
    const manifest = readProjectFiles(base).files.manifest as { id?: unknown } | null;
    const fromManifest = typeof manifest?.id === 'string' && ID_PATTERN.test(manifest.id) ? manifest.id : 'imported';
    const dir = wanted?.trim() || this.freeName(fromManifest);
    const target = this.pathOf(dir);
    if (existsSync(target)) throw new HttpError(409, `文件夹 ${dir} 已经存在`);
    renameSync(base, target);
    return dir;
  }

  cancelImport(importId: string): void {
    rmSync(this.staging(importId), { recursive: true, force: true });
  }

  /** 查看工程导出前体检状态与历史导出压缩包 */
  exportState(dir: string): ProjectExportState {
    const projectDir = this.existing(dir);
    const readiness = inspectExportReadiness(projectDir);
    const exportsDir = join(projectDir, '.exports');
    const history: ExportHistoryItem[] = [];
    if (isRealDirectory(exportsDir)) {
      for (const entry of readdirSync(exportsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.zip')) continue;
        const st = statSync(join(exportsDir, entry.name));
        history.push({
          name: entry.name,
          size: st.size,
          builtAt: st.mtime.toISOString(),
          downloadUrl: `/api/projects/${dir}/exports/file?name=${encodeURIComponent(entry.name)}`,
        });
      }
      history.sort((a, b) => b.builtAt.localeCompare(a.builtAt));
    }
    return { readiness, history };
  }

  /** 执行导出到工程的 .exports/ 目录，同时生成 .zip 供下载 */
  runExport(dir: string, req: ExportRequest): ExportResult {
    const projectDir = this.existing(dir);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const baseName = `${dir}-${req.target}-${stamp}`;
    const outDir = join(projectDir, '.exports', baseName);
    let report;
    try {
      const precompiledBundle =
        req.bundle && typeof req.bundle === 'object' ? (req.bundle as ExportBundle) : undefined;
      report = exportProject({
        projectDir,
        target: req.target,
        outDir,
        ...(req.mediaMode ? { mediaMode: req.mediaMode } : {}),
        ...(req.remoteBase ? { remoteBase: req.remoteBase } : {}),
        ...(req.title ? { title: req.title } : {}),
        ...(req.version ? { version: req.version } : {}),
        ...(req.coverAsset ? { coverAsset: req.coverAsset } : {}),
        ...(req.iconAsset ? { iconAsset: req.iconAsset } : {}),
        ...(req.desktop ? { desktop: req.desktop } : {}),
        ...(req.steam ? { steam: req.steam } : {}),
        ...(req.minigame ? { minigame: req.minigame } : {}),
        ...(req.gameServer ? { gameServer: req.gameServer } : {}),
        ...(precompiledBundle ? { precompiledBundle } : {}),
        forbidPlaceholders: req.forbidPlaceholders === true,
        zip: true,
      });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const zipName = report.zipPath ? basename(report.zipPath) : undefined;
    return {
      target: report.target,
      outDir: report.outDir,
      ...(zipName
        ? { zipName, downloadUrl: `/api/projects/${dir}/exports/file?name=${encodeURIComponent(zipName)}` }
        : {}),
      ...(report.artifacts?.length ? { artifacts: report.artifacts } : {}),
      contentHash: report.contentHash,
      title: report.title,
      version: report.version,
      mediaMode: report.mediaMode,
      bundledFiles: report.bundledFiles,
      remoteFiles: report.remoteFiles,
      ...(report.remoteManifestFile ? { remoteManifestFile: report.remoteManifestFile } : {}),
      placeholderAssets: report.placeholderAssets,
      missingFiles: report.missingFiles,
      totalBytes: report.totalBytes,
      warnings: report.warnings,
    };
  }

  /** 打开已导出的 zip 文件供浏览器下载 */
  openExportZip(dir: string, fileName: string): { abs: string; size: number; name: string } {
    if (!/^[a-zA-Z0-9._-]+\.zip$/.test(fileName)) throw new HttpError(400, '导出文件名不合法');
    const projectDir = this.existing(dir);
    const exportsDir = join(projectDir, '.exports');
    const abs = resolve(exportsDir, fileName);
    if (!abs.startsWith(exportsDir + sep) || !existsSync(abs) || !lstatSync(abs).isFile()) {
      throw new HttpError(404, `找不到导出包：${fileName}`);
    }
    return { abs, size: statSync(abs).size, name: fileName };
  }
}
