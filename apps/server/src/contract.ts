/** 本机服务与编辑器页面之间的数据结构（只有类型，两边都能引用） */
import type { Issue } from '@studio/kernel';
import type { DocEntry, ProjectFiles } from '@studio/project/files';

export type { DocEntry, ProjectFiles };

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
}

export interface ServerInfo {
  /** 工作区目录的绝对路径 */
  workspace: string;
}

export interface ProjectSummary {
  /** 工作区里的文件夹名，同时是接口里的工程标识 */
  dir: string;
  name: string;
  modules: string[];
  flows: number;
  /** 章的数目；没分章时为 0 */
  chapters: number;
  /** 两层的叫法（project.yaml 的 terms，不填为 章 / 节） */
  terms: { chapter: string; section: string };
  characters: number;
  errors: number;
  warnings: number;
}

export interface ProjectDetail {
  dir: string;
  /** 工程文件夹的绝对路径 */
  path: string;
  /** 相对路径 → 文档（project.yaml、modules/、characters/、flows/、assets.yaml、layout/） */
  docs: Record<string, DocEntry>;
  /** 读文件阶段就发现的问题（如 YAML 语法错误） */
  issues: Issue[];
  /** media/ 下的文件 */
  media: MediaFile[];
}

/**
 * 素材文件。GET /api/projects/<dir>/media 列出；
 * PUT /api/projects/<dir>/media?path=media/<文件名>[&force=1] 上传（请求体为文件内容）；
 * GET /api/projects/<dir>/media/file?path=… 读取（支持 Range）；DELETE …/media?path=… 移进回收站。
 */
export interface MediaFile {
  /** 相对工程根目录，如 media/bg_dock.jpg */
  path: string;
  size: number;
}

export interface CreateRequest {
  template: string;
  name: string;
  /** 文件夹名；不填时自动生成 */
  dir?: string;
  /** 画面尺寸（像素），决定客户端宽高比；不填按 1280×720 横屏 */
  screen?: { width: number; height: number };
}

export interface Created {
  dir: string;
}

/** 删除工程的结果：文件夹移到了哪里（相对工作区，如 .trash/20261205-101500-ab12/game_x） */
export interface Removed {
  trash: string;
}

export interface ImportStarted {
  importId: string;
}

/** PUT /api/projects/<dir>/docs?path=<相对路径> */
export interface SaveDocRequest {
  value: unknown;
  /** 编辑器读到时的修订号；新建文件时为 null */
  base: string | null;
  /** 文件在编辑器外被改过时仍然覆盖 */
  force?: boolean;
}

export interface Saved {
  revision: string;
}

/** POST /api/projects/<dir>/trash：把从文件里删掉的一部分（如多图文件中的一张图）存进回收站 */
export interface TrashRequest {
  /** 回收站里的文件名，如 flows/chapter3.yaml */
  path: string;
  value: unknown;
}

export interface ApiError {
  error: string;
  /** conflict：文件在编辑器外被改过（或已被删除 / 已存在） */
  code?: 'conflict';
}

export type ExportTargetId =
  | 'web-static'
  | 'web-server'
  | 'desktop-tauri'
  | 'desktop-steam'
  | 'wechat-game'
  | 'douyin-game';
export type MediaDeliveryMode = 'bundled' | 'remote' | 'hybrid';

export interface ExportTargetInfo {
  id: ExportTargetId;
  name: string;
  description: string;
  available: boolean;
  comingSoon?: boolean;
  defaultMediaMode: MediaDeliveryMode;
  supportedMediaModes: MediaDeliveryMode[];
}

export interface ExportReadiness {
  errors: number;
  warnings: number;
  totalAssets: number;
  placeholderAssets: number;
  missingAssets: number;
  estimatedMediaBytes: number;
  title: string;
  version: string;
  screen: { width: number; height: number };
}

export interface ExportHistoryItem {
  name: string;
  size: number;
  builtAt: string;
  downloadUrl: string;
}

export interface ProjectExportState {
  readiness: ExportReadiness;
  history: ExportHistoryItem[];
}

export interface DesktopExportOptions {
  identifier?: string;
  buildInstaller?: boolean;
}

export interface DesktopBuildEnv {
  ready: boolean;
  rustVersion?: string;
  tauriCli?: string;
  reason?: string;
}

export interface ExportEnvInfo {
  desktop: DesktopBuildEnv;
}

export interface MiniGameExportOptions {
  appId?: string;
}

export interface SteamExportOptions {
  appId?: number;
  depotId?: number;
  branch?: string;
  requireSteam?: boolean;
}

export interface GameServerExportConfig {
  apiBase?: string;
  gameId?: string;
  authMode?: 'guest' | 'account' | 'platform';
  enableCloudSave?: boolean;
  enableTelemetry?: boolean;
  freeChapters?: string[];
}

export interface ExportRequest {
  target: ExportTargetId;
  mediaMode?: MediaDeliveryMode;
  remoteBase?: string;
  title?: string;
  version?: string;
  coverAsset?: string;
  iconAsset?: string;
  forbidPlaceholders?: boolean;
  desktop?: DesktopExportOptions;
  steam?: SteamExportOptions;
  minigame?: MiniGameExportOptions;
  gameServer?: GameServerExportConfig;
  /**
   * 前端使用 @studio/runtime 预编译好的平台无关内容包（bundle.json）。
   * 未来服务端切换至 .NET 8 + MySQL + TOS 时，服务端直接落库并组装目标包，无需在 C# 中重复实现叙事引擎校验与编译。
   */
  bundle?: unknown;
}

export interface ExportResult {
  target: ExportTargetId;
  outDir: string;
  zipName?: string;
  downloadUrl?: string;
  artifacts?: string[];
  contentHash: string;
  title: string;
  version: string;
  mediaMode: MediaDeliveryMode;
  bundledFiles: number;
  remoteFiles: number;
  remoteManifestFile?: string;
  placeholderAssets: string[];
  missingFiles: string[];
  totalBytes: number;
  warnings: string[];
}
