/**
 * 平台导出目标注册表（纯数据，前端编辑器、Node 打包器与未来 .NET 8 服务端共用此枚举与默认策略）。
 */
import type { MediaDeliveryMode } from './bundle.ts';

export type ExportTargetId =
  | 'web-static'
  | 'web-server'
  | 'desktop-tauri'
  | 'desktop-steam'
  | 'wechat-game'
  | 'douyin-game';

export interface ExportTargetInfo {
  id: ExportTargetId;
  name: string;
  description: string;
  available: boolean;
  comingSoon?: boolean;
  defaultMediaMode: MediaDeliveryMode;
  supportedMediaModes: MediaDeliveryMode[];
}

export const EXPORT_TARGETS: readonly ExportTargetInfo[] = [
  {
    id: 'web-static',
    name: 'Web 静态包（itch.io / 云托管）',
    description: '纯静态 HTML 包，支持相对路径，可直接上传 itch.io、Cloudflare Pages、Vercel 或任意静态服务器。',
    available: true,
    defaultMediaMode: 'bundled',
    supportedMediaModes: ['bundled', 'remote', 'hybrid'],
  },
  {
    id: 'web-server',
    name: 'Web 自托管部署包（Nginx / Docker）',
    description: '附带可编辑 config.js、Nginx 配置与 Docker Compose 模板，适合自有服务器对接 TOS 签名服务。',
    available: true,
    defaultMediaMode: 'hybrid',
    supportedMediaModes: ['bundled', 'remote', 'hybrid'],
  },
  {
    id: 'desktop-tauri',
    name: '桌面客户端（Windows / macOS · Tauri）',
    description: '导出标准 Tauri v2 工程包（默认全量离线素材、系统目录存档），本机有 Rust 环境时支持一键构建 .exe / .msi。',
    available: true,
    defaultMediaMode: 'bundled',
    supportedMediaModes: ['bundled', 'hybrid', 'remote'],
  },
  {
    id: 'desktop-steam',
    name: 'Steam 发行包（Windows / macOS · Steamworks）',
    description: '基于 Tauri v2 集成 Steamworks 成就联动、SteamPipe VDF 上传脚本、云存档配置清单及键盘/手柄（Steam Deck）导航。',
    available: true,
    defaultMediaMode: 'bundled',
    supportedMediaModes: ['bundled', 'hybrid', 'remote'],
  },
  {
    id: 'wechat-game',
    name: '微信小游戏工程包',
    description: '导出原生微信小游戏工程（可直接导入微信开发者工具），视频素材走远端 HTTPS 地址。',
    available: true,
    defaultMediaMode: 'remote',
    supportedMediaModes: ['remote', 'hybrid'],
  },
  {
    id: 'douyin-game',
    name: '抖音小游戏工程包',
    description: '导出原生抖音小游戏工程（可直接导入抖音开发者工具），视频素材走远端 HTTPS 地址。',
    available: true,
    defaultMediaMode: 'remote',
    supportedMediaModes: ['remote', 'hybrid'],
  },
];

export function getExportTargetInfo(id: ExportTargetId): ExportTargetInfo {
  const found = EXPORT_TARGETS.find((t) => t.id === id);
  if (!found) throw new Error(`不支持的导出目标：${id}`);
  return found;
}
