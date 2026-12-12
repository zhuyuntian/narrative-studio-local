import type {
  BundleReadiness,
  ExportBundle,
  ExportTargetId,
  ExportTargetInfo,
  GameServerConfig,
  MediaDeliveryMode,
} from '@studio/runtime';

export type { BundleReadiness as ExportReadiness, ExportTargetId, ExportTargetInfo };

export interface DesktopExportOptions {
  /** 应用唯一标识（反向域名），默认 com.narrativestudio.<id> */
  identifier?: string;
  /** 导出后立即调用本机 cargo tauri build 编译 .exe/.msi（需本机安装 Rust 与 Tauri CLI） */
  buildInstaller?: boolean;
}

export interface DesktopBuildEnv {
  ready: boolean;
  rustVersion?: string;
  tauriCli?: string;
  reason?: string;
}

export interface MiniGameExportOptions {
  /** 微信或抖音小游戏 AppID；留空则使用开发者工具测试号 */
  appId?: string;
}

export interface SteamExportOptions {
  /** Steamworks AppID（测试默认 480 Spacewar） */
  appId?: number;
  /** Steamworks DepotID（默认 appId + 1） */
  depotId?: number;
  /** SteamPipe 默认推送的测试分支名，默认 beta */
  branch?: string;
  /** 启用 Steamworks DRM（非 Steam 客户端启动时自动拉起 Steam） */
  requireSteam?: boolean;
}

export interface ExportOptions {
  /** 工程目录绝对路径（CLI 或本地磁盘模式使用；若已传入 precompiledBundle，仅用于解析本地素材文件） */
  projectDir: string;
  target: ExportTargetId;
  /** 导出输出目录（绝对路径） */
  outDir: string;
  /** 素材分发模式；不填使用平台默认值 */
  mediaMode?: MediaDeliveryMode;
  /** 在线素材基地址（remote 或 hybrid 模式使用），如 https://media.example.com/media */
  remoteBase?: string;
  /** hybrid 模式下随包打包的单文件体积上限（字节），默认 2MB */
  hybridMaxBytes?: number;
  /** 覆盖导出游戏名称 */
  title?: string;
  /** 覆盖导出版本号 */
  version?: string;
  /** 标题封面页背景素材 ID（可选） */
  coverAsset?: string;
  /** 应用图标素材 ID（可选，推荐 PNG，用于 Web favicon 与桌面/Steam 应用图标） */
  iconAsset?: string;
  /** 严格模式：若存在未完成的占位素材则阻断导出 */
  forbidPlaceholders?: boolean;
  /** 同时在同级目录生成 .zip 压缩包 */
  zip?: boolean;
  /** 桌面客户端（Tauri）专属参数 */
  desktop?: DesktopExportOptions;
  /** Steam 客户端专属参数 */
  steam?: SteamExportOptions;
  /** 小游戏平台（微信 / 抖音）专属参数 */
  minigame?: MiniGameExportOptions;
  /** 导出游戏对接的游戏运行服配置（写入 config.js，与创作平台服务端独立） */
  gameServer?: GameServerConfig;
  /** 可选：前端已编译好的 ExportBundle（与数据库 / .NET 8 服务端契约一致，无需服务端重跑叙事编译器） */
  precompiledBundle?: ExportBundle;
  /** 可选：自定义已构建的播放器 dist 目录（测试时可传入） */
  playerDistDir?: string;
  /** 可选：自定义已构建的小游戏运行壳 runtime.js 路径（测试时可传入） */
  minigameRuntimePath?: string;
}

export interface ExportReport {
  target: ExportTargetId;
  outDir: string;
  zipPath?: string;
  /** 本机编译产出的安装包路径列表（如 .exe / .msi / .dmg） */
  artifacts?: string[];
  contentHash: string;
  title: string;
  version: string;
  mediaMode: MediaDeliveryMode;
  bundledFiles: number;
  remoteFiles: number;
  /** 当存在远端素材时生成的上传清单文件名（remote-media-manifest.json） */
  remoteManifestFile?: string;
  placeholderAssets: string[];
  missingFiles: string[];
  totalBytes: number;
  warnings: string[];
}
