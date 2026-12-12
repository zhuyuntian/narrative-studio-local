import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  Gamepad2,
  Globe,
  Info,
  Loader2,
  Monitor,
  Package,
  Smartphone,
} from 'lucide-react';
import { asList, asRecord, asText } from '@studio/kernel';
import { filesFromDocs, toRawProject } from '@studio/project/files';
import {
  compileExportBundle,
  EXPORT_TARGETS,
  inspectBundleReadiness,
  type ExportTargetId,
  type ExportTargetInfo,
  type MediaDeliveryMode,
} from '@studio/runtime';
import type { DesktopBuildEnv, ExportHistoryItem, ExportResult, MediaFile } from '@studio/server/contract';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Checkbox } from '@studio/ui/components/checkbox';
import { Input } from '@studio/ui/components/input';
import { cn } from '@studio/ui/lib/utils';
import { api } from '../api.ts';
import { useProject } from '../editor/context.ts';
import { checkHref } from '../route.ts';

const MEDIA_LABELS: Record<MediaDeliveryMode, { title: string; desc: string }> = {
  bundled: { title: '全量随包（离线可玩）', desc: '把所有已登记的正式素材打进导出包，适合 itch.io、离线试玩与桌面端。' },
  hybrid: { title: '混合模式（推荐公网）', desc: '图片与小音频随包提供，大视频走在线地址，兼顾首屏速度与包体大小。' },
  remote: { title: '全量在线（轻量包）', desc: '导出包不含素材文件，全部从在线素材服务或 CDN 加载。' },
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function targetIcon(id: ExportTargetId) {
  if (id === 'desktop-steam') return <Gamepad2 className="size-4 shrink-0" />;
  if (id === 'desktop-tauri') return <Monitor className="size-4 shrink-0" />;
  if (id === 'wechat-game' || id === 'douyin-game') return <Smartphone className="size-4 shrink-0" />;
  return <Globe className="size-4 shrink-0" />;
}

export function ExportPage() {
  const project = useProject();
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [history, setHistory] = useState<ExportHistoryItem[]>([]);
  const [desktopEnv, setDesktopEnv] = useState<DesktopBuildEnv | null>(null);
  const [serverReady, setServerReady] = useState(true);

  const [selectedId, setSelectedId] = useState<ExportTargetId>('web-static');
  const [mediaMode, setMediaMode] = useState<MediaDeliveryMode>('bundled');
  const [remoteBase, setRemoteBase] = useState('');
  const [title, setTitle] = useState('');
  const [version, setVersion] = useState('');
  const [coverAsset, setCoverAsset] = useState('');
  const [iconAsset, setIconAsset] = useState('');
  const [desktopId, setDesktopId] = useState(`com.narrativestudio.${project.dir}`);
  const [buildInstaller, setBuildInstaller] = useState(false);
  const [steamAppId, setSteamAppId] = useState('480');
  const [steamDepotId, setSteamDepotId] = useState('');
  const [steamBranch, setSteamBranch] = useState('beta');
  const [requireSteam, setRequireSteam] = useState(false);
  const [miniGameAppId, setMiniGameAppId] = useState('');
  const [gameApiBase, setGameApiBase] = useState('');
  const [gameServerId, setGameServerId] = useState(project.dir);
  const [gameAuthMode, setGameAuthMode] = useState<'guest' | 'account' | 'platform'>('guest');
  const [enableCloudSave, setEnableCloudSave] = useState(true);
  const [enableTelemetry, setEnableTelemetry] = useState(true);
  const [freeChaptersText, setFreeChaptersText] = useState('');
  const [forbidPlaceholders, setForbidPlaceholders] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);

  const load = useCallback(async () => {
    try {
      const files = await api.media(project.dir);
      setMediaFiles(files);
    } catch {
      // 忽略单次拉取失败，仍可基于内存文档预览
    }
    try {
      const [expState, env] = await Promise.all([api.exportState(project.dir), api.exportEnv().catch(() => null)]);
      setHistory(expState.history);
      if (env) setDesktopEnv(env.desktop);
      setServerReady(true);
    } catch {
      setServerReady(false);
    }
  }, [project.dir]);

  useEffect(() => {
    void load();
  }, [load]);

  // 体检完全在浏览器端基于 project.values（来自任意后端/数据库）实时计算
  const readiness = useMemo(() => {
    const { files, issues } = filesFromDocs(project.values);
    const raw = toRawProject(files);
    return inspectBundleReadiness(raw, mediaFiles, [...project.issues, ...issues]);
  }, [project.values, project.issues, mediaFiles]);

  useEffect(() => {
    setTitle((prev) => prev || readiness.title);
    setVersion((prev) => prev || readiness.version);
  }, [readiness.title, readiness.version]);

  const currentTarget = EXPORT_TARGETS.find((t) => t.id === selectedId) ?? EXPORT_TARGETS[0];

  const onSelectTarget = (t: ExportTargetInfo) => {
    setSelectedId(t.id);
    setMediaMode(t.defaultMediaMode);
    setExportError(null);
  };

  // 从素材清单中挑出可用作封面/图标的图片类素材
  const imageAssets = useMemo(() => {
    const rawAssets = asList(project.values['assets.yaml']);
    const out: { id: string; label: string; file: string }[] = [];
    for (const item of rawAssets) {
      const r = asRecord(item);
      const id = asText(r.id);
      const type = asText(r.type);
      if (!id || (type !== 'bg' && type !== 'image' && type !== 'portrait')) continue;
      const name = asText(r.name);
      const file = asText(r.file);
      out.push({ id, label: name ? `${name} (${id})` : id, file });
    }
    return out;
  }, [project.values]);

  /** 在浏览器端用 @studio/runtime 编译出与后端无关的 ExportBundle */
  const compileInBrowser = () => {
    if (!currentTarget) throw new Error('请选择目标平台');
    const { files, issues } = filesFromDocs(project.values);
    const raw = toRawProject(files);
    return compileExportBundle(raw, {
      target: currentTarget.id,
      mediaMode,
      builtAt: new Date().toISOString(),
      mediaFiles,
      extraIssues: [...project.issues, ...issues],
      ...(remoteBase.trim() ? { remoteBase: remoteBase.trim() } : {}),
      ...(title.trim() ? { title: title.trim() } : {}),
      ...(version.trim() ? { version: version.trim() } : {}),
      ...(coverAsset ? { coverAsset } : {}),
      ...(iconAsset ? { iconAsset } : {}),
      forbidPlaceholders,
    });
  };

  /** 纯前端下载 bundle.json（不依赖服务端打包接口） */
  const onDownloadBundleJson = () => {
    setExportError(null);
    try {
      const compiled = compileInBrowser();
      const blob = new Blob([JSON.stringify(compiled.exportBundle, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.dir}-v${compiled.exportBundle.meta.version}-bundle.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError((e as Error).message);
    }
  };

  /** 前端编译 bundle.json 后提交给服务端（当前 Node / 未来 .NET 8 + MySQL + TOS）组装目标平台发布包 */
  const onExport = async () => {
    if (!currentTarget || !currentTarget.available) return;
    setExporting(true);
    setExportError(null);
    setResult(null);
    try {
      await project.store.flush();
      const compiled = compileInBrowser();
      const res = await api.runExport(project.dir, {
        target: currentTarget.id,
        mediaMode,
        ...(remoteBase.trim() ? { remoteBase: remoteBase.trim() } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(version.trim() ? { version: version.trim() } : {}),
        ...(coverAsset ? { coverAsset } : {}),
        ...(iconAsset ? { iconAsset } : {}),
        ...(currentTarget.id === 'desktop-tauri' || currentTarget.id === 'desktop-steam'
          ? {
              desktop: {
                ...(desktopId.trim() ? { identifier: desktopId.trim() } : {}),
                buildInstaller: desktopEnv?.ready ? buildInstaller : false,
              },
            }
          : {}),
        ...(currentTarget.id === 'desktop-steam'
          ? {
              steam: {
                ...(Number(steamAppId) > 0 ? { appId: Math.floor(Number(steamAppId)) } : {}),
                ...(Number(steamDepotId) > 0 ? { depotId: Math.floor(Number(steamDepotId)) } : {}),
                ...(steamBranch.trim() ? { branch: steamBranch.trim() } : {}),
                requireSteam,
              },
            }
          : {}),
        ...(currentTarget.id === 'wechat-game' || currentTarget.id === 'douyin-game'
          ? { minigame: { ...(miniGameAppId.trim() ? { appId: miniGameAppId.trim() } : {}) } }
          : {}),
        ...(gameApiBase.trim()
          ? {
              gameServer: {
                apiBase: gameApiBase.trim(),
                ...(gameServerId.trim() ? { gameId: gameServerId.trim() } : {}),
                authMode: gameAuthMode,
                enableCloudSave,
                enableTelemetry,
                ...(freeChaptersText.trim()
                  ? {
                      freeChapters: freeChaptersText
                        .split(/[,，\s]+/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }
                  : {}),
              },
            }
          : {}),
        forbidPlaceholders,
        bundle: compiled.exportBundle,
      });
      setResult(res);
      setServerReady(true);
      const refreshed = await api.exportState(project.dir).catch(() => null);
      if (refreshed) setHistory(refreshed.history);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('没有这个接口')) {
        setServerReady(false);
        setExportError('当前运行中的本机服务尚未加载打包接口，请重启 pnpm editor 后再点「生成发布包」（或先点右侧按钮导出 bundle.json）。');
      } else {
        setExportError(msg);
      }
    } finally {
      setExporting(false);
    }
  };

  const hasBlockingErrors = readiness.errors > 0;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-6 text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">导出与多平台发布</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            由前端编译并校验出平台无关内容包（bundle.json，自动带内容指纹），提交给服务端（当前本机服务 / 后期 .NET 8 + MySQL + TOS）组装目标平台发布包。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          刷新状态
        </Button>
      </div>

      {!serverReady && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
          <Info className="mt-0.5 size-4 shrink-0" />
          <div>
            检测到当前运行的后端服务尚未开启打包接口（如刚更新代码，请重启终端里的 <code className="font-mono">pnpm editor</code>）。
            页面体检与「仅导出 bundle.json」不受影响，可直接使用。
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
        {/* 左侧：目标平台列表 */}
        <div className="flex flex-col gap-2.5 md:col-span-5">
          <div className="text-xs font-medium text-muted-foreground">选择目标平台</div>
          {EXPORT_TARGETS.map((t) => {
            const active = t.id === selectedId;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTarget(t)}
                className={cn(
                  'flex flex-col gap-1.5 rounded-lg border p-3.5 text-left transition-colors',
                  active ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40',
                  !t.available && 'opacity-70',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    {targetIcon(t.id)}
                    {t.name}
                  </span>
                  {t.available ? (
                    <Badge variant="secondary">可用</Badge>
                  ) : (
                    <Badge variant="outline">后续阶段</Badge>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{t.description}</p>
              </button>
            );
          })}
        </div>

        {/* 右侧：体检 + 配置 + 导出 */}
        <div className="flex flex-col gap-4 md:col-span-7">
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center justify-between">
              <span className="font-medium">导出前体检</span>
              <span className="font-mono text-xs text-muted-foreground">
                画面 {readiness.screen.width}×{readiness.screen.height}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-md bg-muted/50 p-2">
                <div className="text-muted-foreground">校验错误</div>
                <div className={cn('mt-0.5 text-base font-semibold', readiness.errors > 0 && 'text-destructive')}>
                  {readiness.errors}
                </div>
              </div>
              <div className="rounded-md bg-muted/50 p-2">
                <div className="text-muted-foreground">校验警告</div>
                <div className="mt-0.5 text-base font-semibold">{readiness.warnings}</div>
              </div>
              <div className="rounded-md bg-muted/50 p-2">
                <div className="text-muted-foreground">占位素材</div>
                <div className="mt-0.5 text-base font-semibold">
                  {readiness.placeholderAssets} / {readiness.totalAssets}
                </div>
              </div>
              <div className="rounded-md bg-muted/50 p-2">
                <div className="text-muted-foreground">已就绪素材体积</div>
                <div className="mt-0.5 text-base font-semibold">{formatSize(readiness.estimatedMediaBytes)}</div>
              </div>
            </div>
            {hasBlockingErrors && (
              <div className="mt-3 flex items-center justify-between rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="size-3.5" />
                  存在 {readiness.errors} 处错误，修复后才能导出。
                </span>
                <a href={checkHref(project.dir)} className="font-medium underline">
                  前往检查面板
                </a>
              </div>
            )}
          </div>

          {currentTarget && (
            <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
              <div className="font-medium">发布配置 · {currentTarget.name}</div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">游戏显示名称</span>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：青梧公寓" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">发布版本号</span>
                  <Input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="如：1.0.0" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">标题页封面图（可选，选工程内背景/图片）</span>
                  <select
                    value={coverAsset}
                    onChange={(e) => setCoverAsset(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="">默认深色标题封面</option>
                    {imageAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">应用图标（推荐 PNG，用于网页/桌面/Steam）</span>
                  <select
                    value={iconAsset}
                    onChange={(e) => setIconAsset(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="">默认应用图标</option>
                    {imageAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">素材分发方式</span>
                <div className="grid grid-cols-1 gap-2">
                  {currentTarget.supportedMediaModes.map((mode) => {
                    const info = MEDIA_LABELS[mode];
                    const active = mediaMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setMediaMode(mode)}
                        className={cn(
                          'flex flex-col gap-0.5 rounded-md border px-3 py-2 text-left transition-colors',
                          active ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40',
                        )}
                      >
                        <span className="text-xs font-medium">{info.title}</span>
                        <span className="text-xs text-muted-foreground">{info.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {mediaMode !== 'bundled' && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    在线素材地址（mediaBase，可留空并在部署后改 config.js）
                  </span>
                  <Input
                    value={remoteBase}
                    onChange={(e) => setRemoteBase(e.target.value)}
                    placeholder="https://media.example.com/media"
                  />
                </label>
              )}

              {(currentTarget.id === 'desktop-tauri' || currentTarget.id === 'desktop-steam') && (
                <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">
                      {currentTarget.id === 'desktop-steam' ? 'Steam 客户端（Tauri v2 + Steamworks）配置' : '桌面客户端（Tauri v2）配置'}
                    </span>
                    <span className="text-muted-foreground">
                      存档自动写入系统用户目录（兼容 Steam 云存档）
                    </span>
                  </div>
                  {currentTarget.id === 'desktop-steam' && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">Steam AppID（测试默认 480）</span>
                        <Input
                          value={steamAppId}
                          onChange={(e) => setSteamAppId(e.target.value)}
                          placeholder="480"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">DepotID（留空默认 AppID+1）</span>
                        <Input
                          value={steamDepotId}
                          onChange={(e) => setSteamDepotId(e.target.value)}
                          placeholder={Number(steamAppId) > 0 ? String(Math.floor(Number(steamAppId)) + 1) : '481'}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">SteamPipe 推送分支</span>
                        <Input
                          value={steamBranch}
                          onChange={(e) => setSteamBranch(e.target.value)}
                          placeholder="beta"
                        />
                      </label>
                    </div>
                  )}
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">应用唯一标识（反向域名，如 com.studio.mygame）</span>
                    <Input
                      value={desktopId}
                      onChange={(e) => setDesktopId(e.target.value)}
                      placeholder={`com.narrativestudio.${project.dir}`}
                    />
                  </label>
                  {currentTarget.id === 'desktop-steam' && (
                    <div className="flex flex-col gap-1.5 text-xs">
                      <label className="flex items-center gap-2">
                        <Checkbox checked={requireSteam} onCheckedChange={(v) => setRequireSteam(v === true)} />
                        <span>强制通过 Steam 启动（DRM：未从 Steam 启动时自动拉起 Steam）</span>
                      </label>
                      <div className="text-muted-foreground">
                        将自动提取工程内全部结局与章节通关生成 Steam 成就映射（内置进 bundle.json 并导出 steam/achievements.csv），同时支持键盘与 Steam Deck 手柄导航。
                      </div>
                    </div>
                  )}
                  <div className="flex flex-col gap-1.5 text-xs">
                    <label className={cn('flex items-center gap-2', !desktopEnv?.ready && 'opacity-60')}>
                      <Checkbox
                        disabled={!desktopEnv?.ready}
                        checked={desktopEnv?.ready ? buildInstaller : false}
                        onCheckedChange={(v) => setBuildInstaller(v === true)}
                      />
                      <span>
                        {currentTarget.id === 'desktop-steam'
                          ? '导出后立即在本机编译绿色可执行文件'
                          : '导出后立即在本机编译安装包（.exe / .msi）'}
                      </span>
                    </label>
                    {desktopEnv ? (
                      desktopEnv.ready ? (
                        <div className="text-emerald-700 dark:text-emerald-300">
                          本机构建环境已就绪：{desktopEnv.rustVersion} · {desktopEnv.tauriCli}
                        </div>
                      ) : (
                        <div className="text-muted-foreground">{desktopEnv.reason}</div>
                      )
                    ) : (
                      <div className="text-muted-foreground">正在检测本机 Rust / Tauri 构建环境……</div>
                    )}
                  </div>
                </div>
              )}

              {(currentTarget.id === 'wechat-game' || currentTarget.id === 'douyin-game') && (
                <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">
                      {currentTarget.id === 'wechat-game' ? '微信小游戏' : '抖音小游戏'}工程配置
                    </span>
                    <span className="text-muted-foreground">
                      屏幕方向自动设为 {readiness.screen.height >= readiness.screen.width ? '竖屏 (portrait)' : '横屏 (landscape)'}
                    </span>
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">小游戏 AppID（留空则使用开发者工具测试号预览）</span>
                    <Input
                      value={miniGameAppId}
                      onChange={(e) => setMiniGameAppId(e.target.value)}
                      placeholder={currentTarget.id === 'wechat-game' ? 'wx1234567890abcdef' : 'tt1234567890abcdef'}
                    />
                  </label>
                  <div className="text-xs text-muted-foreground">
                    提示：微信 / 抖音小游戏主包体积限制为 4 MB，视频素材必须使用 <strong>HTTPS</strong> 远端地址（上方 mediaBase），并在平台后台配置合法域名。
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-3 rounded-md border bg-muted/20 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">游戏运行服对接（与创作平台独立，写入 config.js）</span>
                  <span className="text-muted-foreground">留空则纯本地单机运行</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">游戏运行服地址（apiBase）</span>
                    <Input
                      value={gameApiBase}
                      onChange={(e) => setGameApiBase(e.target.value)}
                      placeholder="https://game-api.example.com 或 http://127.0.0.1:4700"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">运行服游戏标识（gameId）</span>
                    <Input
                      value={gameServerId}
                      onChange={(e) => setGameServerId(e.target.value)}
                      placeholder={project.dir}
                    />
                  </label>
                </div>
                {gameApiBase.trim() && (
                  <>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">登录方式</span>
                        <div className="flex gap-1.5">
                          {(
                            [
                              ['guest', '游客自动'],
                              ['account', '账号密码'],
                              ['platform', '渠道静默'],
                            ] as const
                          ).map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setGameAuthMode(mode)}
                              className={cn(
                                'rounded border px-2 py-1 text-xs',
                                gameAuthMode === mode ? 'border-primary bg-primary/10 font-medium' : 'border-border',
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">免费章节 ID（逗号分隔，留空全部免费）</span>
                        <Input
                          value={freeChaptersText}
                          onChange={(e) => setFreeChaptersText(e.target.value)}
                          placeholder="如：ch1"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-4 text-xs">
                      <label className="flex items-center gap-2">
                        <Checkbox checked={enableCloudSave} onCheckedChange={(v) => setEnableCloudSave(v === true)} />
                        <span>开启云存档同步（本地缓存兜底）</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <Checkbox checked={enableTelemetry} onCheckedChange={(v) => setEnableTelemetry(v === true)} />
                        <span>上报选项与结局（展示全服选择比例）</span>
                      </label>
                    </div>
                  </>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={forbidPlaceholders} onCheckedChange={(v) => setForbidPlaceholders(v === true)} />
                <span>严格发布模式：若工程仍有占位素材则阻止导出</span>
              </label>

              {exportError && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs whitespace-pre-wrap text-destructive">
                  {exportError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  disabled={!currentTarget.available || hasBlockingErrors || exporting}
                  onClick={() => void onExport()}
                >
                  {exporting ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Package className="mr-1.5 size-4" />}
                  {exporting ? '正在打包导出……' : currentTarget.available ? '生成发布包' : '该平台将在后续阶段开放'}
                </Button>
                <Button variant="outline" disabled={hasBlockingErrors || exporting} onClick={onDownloadBundleJson}>
                  <FileJson className="mr-1.5 size-4" />
                  仅导出内容包 (bundle.json)
                </Button>
              </div>
            </div>
          )}

          {result && (
            <div className="flex flex-col gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="size-4" />
                  导出成功：{result.title} v{result.version}
                </span>
                {result.downloadUrl && result.zipName && (
                  <a
                    href={result.downloadUrl}
                    download={result.zipName}
                    className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground no-underline hover:opacity-90"
                  >
                    <Download className="size-3.5" />
                    下载 ZIP 发布包
                  </a>
                )}
              </div>
              {result.artifacts && result.artifacts.length > 0 && (
                <div className="rounded bg-emerald-500/10 p-2 text-xs">
                  <div className="font-medium">已生成本机安装包：</div>
                  {result.artifacts.map((a) => (
                    <div key={a} className="truncate font-mono text-[11px]" title={a}>
                      {a}
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                <div>内容指纹：{result.contentHash.slice(0, 16)}</div>
                <div>包体大小：{formatSize(result.totalBytes)}</div>
                <div>随包素材：{result.bundledFiles} 个</div>
                <div>
                  在线素材：{result.remoteFiles} 个
                  {result.remoteManifestFile ? `（已生成 ${result.remoteManifestFile}）` : ''}
                </div>
              </div>
              <div className="truncate font-mono text-[11px] text-muted-foreground" title={result.outDir}>
                输出目录：{result.outDir}
              </div>
              {result.warnings.length > 0 && (
                <div className="mt-1 rounded bg-muted/60 p-2 text-xs text-muted-foreground">
                  {result.warnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {history.length > 0 && (
            <div className="rounded-lg border bg-card p-4">
              <div className="mb-2.5 font-medium">最近导出的发布包</div>
              <div className="flex flex-col gap-1.5">
                {history.slice(0, 8).map((item) => (
                  <div
                    key={item.name}
                    className="flex items-center justify-between rounded-md bg-muted/40 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono">{item.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {formatSize(item.size)} · {new Date(item.builtAt).toLocaleString()}
                      </div>
                    </div>
                    <a
                      href={item.downloadUrl}
                      download={item.name}
                      className="inline-flex shrink-0 items-center gap-1 rounded border px-2.5 py-1 text-xs no-underline hover:bg-background"
                    >
                      <Download className="size-3" />
                      下载
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
