/** 调用本机服务 */
import { importableSegments } from '@studio/project/files';
import type {
  ApiError,
  CreateRequest,
  Created,
  ExportEnvInfo,
  ExportRequest,
  ExportResult,
  ExportTargetInfo,
  Removed,
  ImportStarted,
  MediaFile,
  ProjectDetail,
  ProjectExportState,
  ProjectSummary,
  Saved,
  SaveDocRequest,
  ServerInfo,
  TemplateInfo,
  TrashRequest,
} from '@studio/server/contract';
import { ConflictError, type Saver } from './model/store.ts';

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isFile = body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        'x-studio': '1',
        ...(body === undefined || isFile ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: isFile ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new Error('连不上本机服务，请确认运行 pnpm editor 的窗口还开着');
  }
  const data = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const err = data as ApiError | null;
    const message = err?.error ?? `请求失败（${response.status}）`;
    throw err?.code === 'conflict' ? new ConflictError(message) : new Error(message);
  }
  return data as T;
}

const mediaUrl = (dir: string, path: string) => `/api/projects/${dir}/media?path=${encodeURIComponent(path)}`;
/** 预览素材文件用的地址（<img>、<video>、<audio> 的 src） */
export const mediaFileUrl = (dir: string, path: string) =>
  `/api/projects/${dir}/media/file?path=${encodeURIComponent(path)}`;

const docUrl = (dir: string, path: string) => `/api/projects/${dir}/docs?path=${encodeURIComponent(path)}`;

export const api = {
  info: () => call<ServerInfo>('GET', '/api/info'),
  templates: () => call<TemplateInfo[]>('GET', '/api/templates'),
  exportTargets: () => call<ExportTargetInfo[]>('GET', '/api/export-targets'),
  exportEnv: () => call<ExportEnvInfo>('GET', '/api/export-env'),
  projects: () => call<ProjectSummary[]>('GET', '/api/projects'),
  project: (dir: string) => call<ProjectDetail>('GET', `/api/projects/${dir}`),
  create: (request: CreateRequest) => call<Created>('POST', '/api/projects', request),
  removeProject: (dir: string) => call<Removed>('DELETE', `/api/projects/${dir}`),
  exportState: (dir: string) => call<ProjectExportState>('GET', `/api/projects/${dir}/exports`),
  runExport: (dir: string, request: ExportRequest) => call<ExportResult>('POST', `/api/projects/${dir}/exports`, request),

  media: (dir: string) => call<MediaFile[]>('GET', `/api/projects/${dir}/media`),
  /** 上传素材文件到 path（media/ 下）；已有同名文件时报冲突，force 覆盖 */
  uploadMedia: (dir: string, path: string, file: Blob, force = false) =>
    call<MediaFile>('PUT', `${mediaUrl(dir, path)}${force ? '&force=1' : ''}`, file),
  deleteMedia: (dir: string, path: string) => call('DELETE', mediaUrl(dir, path)),

  /** 给编辑器数据层用的保存接口 */
  saver(dir: string): Saver {
    return {
      save: (path, value, base, force) =>
        call<Saved>('PUT', docUrl(dir, path), { value, base, ...(force ? { force } : {}) } satisfies SaveDocRequest),
      remove: async (path, base, force) => {
        const query = `${base ? `&base=${encodeURIComponent(base)}` : ''}${force ? '&force=1' : ''}`;
        await call('DELETE', `${docUrl(dir, path)}${query}`);
      },
      trash: async (path, value) => {
        await call('POST', `/api/projects/${dir}/trash`, { path, value } satisfies TrashRequest);
      },
    };
  },

  /** files 来自选择文件夹的输入框；只上传工程格式认识的文件 */
  async importFolder(files: readonly File[]): Promise<Created> {
    const entries = files.flatMap((file) => {
      // webkitRelativePath 以所选文件夹名开头
      const path = file.webkitRelativePath.split('/').slice(1).join('/');
      return importableSegments(path) ? [{ file, path }] : [];
    });
    if (!entries.some((e) => e.path === 'project.yaml'))
      throw new Error('选中的文件夹里没有 project.yaml，不是工程文件夹');
    const { importId } = await call<ImportStarted>('POST', '/api/imports');
    try {
      for (const { file, path } of entries) {
        await call('PUT', `/api/imports/${importId}/files?path=${encodeURIComponent(path)}`, file);
      }
      return await call<Created>('POST', `/api/imports/${importId}/finish`, {});
    } catch (e) {
      await call('DELETE', `/api/imports/${importId}`).catch(() => undefined);
      throw e;
    }
  },
};
