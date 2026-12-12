/**
 * 微信 / 抖音原生小游戏启动入口：
 * 在 game.js 中调用 bootMiniGame(bundle, config) 即可运行完整剧情、自动存档、音频、视频与章节回溯。
 */
import type { Action } from '@studio/kernel';
import {
  GameServerClient,
  RemoteSyncStore,
  resolveMedia,
  RuntimeSession,
  type ExportBundle,
  type GameServerConfig,
  type ResolvedMedia,
} from '@studio/runtime';
import {
  createMiniGameAdapter,
  createMiniGameTransport,
  detectMiniGameHost,
  type MiniGameAudio,
  type MiniGameVideo,
} from './platform.ts';
import { computeStageRect, ImageCache, renderFrame, type Hitbox } from './renderer.ts';

export interface MiniGameBootConfig extends GameServerConfig {
  mediaBase?: string;
  platform?: 'wechat' | 'douyin';
}

export async function bootMiniGame(exportBundle: ExportBundle, config?: MiniGameBootConfig): Promise<RuntimeSession> {
  const { platform, host } = detectMiniGameHost(config?.platform);
  const localAdapter = createMiniGameAdapter(platform, host, {
    ...(config?.mediaBase ? { mediaBase: config.mediaBase } : {}),
  });

  let serverClient: GameServerClient | null = null;
  let signedUrls: Record<string, string> = {};
  let remoteBase = config?.mediaBase;

  if (config?.apiBase) {
    const client = new GameServerClient({
      apiBase: config.apiBase,
      gameId: config.gameId || exportBundle.meta.id,
      transport: createMiniGameTransport(host),
      nowMs: () => Date.now(),
      tokenStore: localAdapter.store,
    });
    const boot = await client.bootstrap().catch(() => null);
    if (boot?.mediaBase) remoteBase = boot.mediaBase;

    const restored = await client.restoreAuth();
    if (!restored) {
      let loggedIn = false;
      if (config.authMode === 'platform' && host.login) {
        const code = await new Promise<string | null>((resolve) => {
          host.login?.({
            success: (r) => resolve(r.code ?? null),
            fail: () => resolve(null),
          });
        });
        if (code) {
          const provider = platform === 'wechat-game' ? 'wechat' : 'douyin';
          loggedIn = await client
            .login({ provider, code })
            .then(() => true)
            .catch(() => false);
        }
      }
      if (!loggedIn) {
        const deviceId = await client.getOrCreateDeviceId(localAdapter.newSeed);
        await client.login({ provider: 'guest', deviceId }).catch(() => undefined);
      }
    }

    await client.getEntitlements().catch(() => undefined);
    if (boot?.mediaAuthRequired) {
      const paths = Object.values(exportBundle.media.entries)
        .filter((e) => e.delivery === 'remote' && e.status !== 'placeholder')
        .map((e) => e.file);
      if (paths.length > 0) signedUrls = await client.signMedia(paths).catch(() => ({}));
    }
    serverClient = client;
  }

  const store =
    serverClient && config?.enableCloudSave !== false
      ? new RemoteSyncStore(localAdapter.store, serverClient, exportBundle.contentHash)
      : localAdapter.store;
  const adapter = createMiniGameAdapter(platform, host, {
    ...(remoteBase ? { mediaBase: remoteBase } : {}),
    store,
  });
  const session = await RuntimeSession.open(exportBundle, adapter);

  const sys = host.getSystemInfoSync();
  const dpr = Math.max(1, sys.pixelRatio ?? 1);
  const screenW = sys.windowWidth;
  const screenH = sys.windowHeight;
  const canvas = host.createCanvas();
  canvas.width = Math.round(screenW * dpr);
  canvas.height = Math.round(screenH * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化小游戏 Canvas 2D 上下文');
  ctx.scale(dpr, dpr);

  const stage = computeStageRect(screenW, screenH, exportBundle.meta.screen);

  let started = false;
  let panel: 'none' | 'chapters' | 'settings' | 'history' = 'none';
  let treeChapterId: string | null = null;
  let hitboxes: Hitbox[] = [];
  let hidden = false;

  // 音视频播放状态
  let bgmAudio: MiniGameAudio | null = null;
  let bgmUrlNow: string | null = null;
  let voiceAudio: MiniGameAudio | null = null;
  let lastTextKey = -1;
  let lastSfxKey = -1;
  let activeVideo: MiniGameVideo | null = null;
  let activeVideoKey: string | null = null;

  // 选项弹出与限时倒计时状态
  let revealedKey: string | null = null;
  let endedVideoKey: number | null = null;
  let timerKey: string | null = null;
  let timerLeftMs: number | null = null;
  let timerTotalMs: number | null = null;
  let timerFiredKey: string | null = null;
  let lastTickAt = Date.now();

  const mediaOf = (id: string): ResolvedMedia =>
    resolveMedia(exportBundle, id, {
      bundledBase: 'media',
      ...(adapter.remoteBase ? { remoteBase: adapter.remoteBase } : {}),
      signedUrls,
    });

  const destroyVideo = () => {
    if (activeVideo) {
      try {
        activeVideo.destroy();
      } catch {
        // ignore
      }
      activeVideo = null;
      activeVideoKey = null;
    }
  };

  const syncMediaAndTimer = () => {
    if (!started) {
      destroyVideo();
      return;
    }
    const snap = session.getSnapshot();
    const { scene, pending, advancing } = snap;
    const settings = snap.profile.settings;
    const sound = settings.sound;

    // 1. BGM
    const nextBgmUrl = scene.bgm && sound ? mediaOf(scene.bgm).url : null;
    if (nextBgmUrl !== bgmUrlNow) {
      if (bgmAudio) {
        bgmAudio.stop();
        bgmAudio.destroy();
        bgmAudio = null;
      }
      bgmUrlNow = nextBgmUrl;
      if (nextBgmUrl) {
        const a = host.createInnerAudioContext();
        a.src = nextBgmUrl;
        a.loop = true;
        a.volume = settings.bgmVolume;
        a.play();
        bgmAudio = a;
      }
    }

    // 2. 配音
    const line = scene.text && 'line' in scene.text ? scene.text.line : null;
    const textKey = scene.text?.key ?? -1;
    if (textKey !== lastTextKey) {
      lastTextKey = textKey;
      if (voiceAudio) {
        voiceAudio.stop();
        voiceAudio.destroy();
        voiceAudio = null;
      }
      const vUrl = line?.voice && sound ? mediaOf(line.voice).url : null;
      if (vUrl) {
        const a = host.createInnerAudioContext();
        a.src = vUrl;
        a.play();
        voiceAudio = a;
      }
    }

    // 3. 音效
    const sfxKey = scene.sfx?.key ?? -1;
    if (sfxKey !== lastSfxKey) {
      lastSfxKey = sfxKey;
      const sUrl = scene.sfx && sound ? mediaOf(scene.sfx.asset).url : null;
      if (sUrl) {
        const a = host.createInnerAudioContext();
        a.src = sUrl;
        a.play();
      }
    }

    // 4. 原生视频（wx.createVideo / tt.createVideo，远端 HTTPS 地址播放）
    const choosing = !!(pending && 'options' in pending && !advancing);
    const timing = choosing && 'options' in pending ? pending.timing : undefined;
    const timingKey = timing?.key ?? null;

    if (!scene.video || panel !== 'none') {
      destroyVideo();
    } else if (host.createVideo) {
      const thenId = scene.video.then;
      const useThen = Boolean(thenId && endedVideoKey === scene.video.key);
      const assetId = useThen && thenId ? thenId : scene.video.asset;
      const vUrl = mediaOf(assetId).url;
      const keyStr = `${scene.video.key}:${useThen ? 'then' : 'main'}`;
      if (!vUrl) {
        destroyVideo();
      } else if (keyStr !== activeVideoKey) {
        destroyVideo();
        activeVideoKey = keyStr;
        const vid = host.createVideo({
          x: stage.x,
          y: stage.y,
          width: stage.w,
          height: stage.h,
          src: vUrl,
          autoplay: true,
          loop: useThen ? true : scene.video.loop,
          muted: !sound,
          controls: false,
          obeyMuteSwitch: false,
          objectFit: 'contain',
        });
        const videoStepKey = scene.video.key;
        const hasThen = !!scene.video.then;
        vid.onTimeUpdate?.((res) => {
          const at = timing?.video?.appearAt;
          if (timingKey && at !== undefined && res.position >= at && revealedKey !== timingKey) {
            revealedKey = timingKey;
            draw();
          }
        });
        vid.onEnded?.(() => {
          if (timingKey && revealedKey !== timingKey) revealedKey = timingKey;
          if (hasThen && !useThen) {
            endedVideoKey = videoStepKey;
            syncMediaAndTimer();
          }
          draw();
        });
        activeVideo = vid;
      }
    }

    // 5. 限时倒计时初始化
    const effectiveSec =
      timing?.timer && settings.timerMode !== 'off'
        ? timing.timer * (settings.timerMode === 'relaxed' ? 2 : 1)
        : undefined;
    if (timingKey !== timerKey) {
      timerKey = timingKey;
      timerFiredKey = null;
      if (timingKey && effectiveSec) {
        timerTotalMs = effectiveSec * 1000;
        timerLeftMs = timerTotalMs;
      } else {
        timerTotalMs = null;
        timerLeftMs = null;
      }
    }
  };

  const actAndRedraw = (action: Action) => {
    const beforePending = session.getSnapshot().state.pending;
    void session.act(action).then(() => {
      if (serverClient && config?.enableTelemetry !== false && action.t === 'choose' && beforePending?.kind === 'choice') {
        void serverClient
          .sendEvents([
            {
              type: 'choice',
              key: `${beforePending.flowId}/${beforePending.nodeId}`,
              optionIndex: action.index,
              contentHash: exportBundle.contentHash,
              at: new Date().toISOString(),
            },
          ])
          .catch(() => undefined);
      }
      syncMediaAndTimer();
      draw();
    });
  };

  const draw = () => {
    const snap = session.getSnapshot();
    const choosing = !!(snap.pending && 'options' in snap.pending && !snap.advancing);
    const timing = choosing && 'options' in snap.pending ? snap.pending.timing : undefined;
    const timingKey = timing?.key ?? null;
    const videoUrl = snap.scene.video ? mediaOf(snap.scene.video.asset).url : null;
    const gated = !!timing?.video && !!videoUrl && snap.scene.video?.loop === false;
    const revealed = !gated || revealedKey === timingKey;

    hitboxes = renderFrame(ctx, images, {
      stage,
      screenW,
      screenH,
      started,
      snap,
      session,
      panel,
      treeChapterId,
      revealed,
      timerLeftMs,
      timerTotalMs,
      mediaOf,
      onStart: () => {
        started = true;
        syncMediaAndTimer();
        draw();
      },
      onAdvance: () => actAndRedraw({ t: 'advance' }),
      onReveal: () => {
        revealedKey = timingKey;
        draw();
      },
      onActChoice: (index) => actAndRedraw({ t: 'choose', index }),
      onActAction: (action) => actAndRedraw(action as Action),
      onRestart: () =>
        void session.restart().then(() => {
          syncMediaAndTimer();
          draw();
        }),
      onRewind: () =>
        void session.rewindBadEnd().then(() => {
          syncMediaAndTimer();
          draw();
        }),
      onDismissNotice: () => {
        session.dismissNotice();
        draw();
      },
      onOpenPanel: (p) => {
        panel = p;
        syncMediaAndTimer();
        draw();
      },
      onSelectTreeChapter: (id) => {
        treeChapterId = id;
        draw();
      },
      onStartChapter: (id) =>
        void session.startChapter(id).then(() => {
          panel = 'none';
          syncMediaAndTimer();
          draw();
        }),
      onJumpChoice: (chId, key) =>
        void session.jumpToChoice(chId, key).then(() => {
          panel = 'none';
          syncMediaAndTimer();
          draw();
        }),
      onToggleSound: () =>
        void session.updateSettings({ sound: !snap.profile.settings.sound }).then(() => {
          syncMediaAndTimer();
          draw();
        }),
      onCycleTimerMode: () => {
        const cur = snap.profile.settings.timerMode;
        const next = cur === 'normal' ? 'relaxed' : cur === 'relaxed' ? 'off' : 'normal';
        void session.updateSettings({ timerMode: next }).then(() => {
          timerKey = null;
          syncMediaAndTimer();
          draw();
        });
      },
    });
    // 静默预加载下一幕图片
    if (started) {
      for (const id of snap.nextAssetIds) {
        const kind = exportBundle.media.entries[id]?.kind;
        if (kind === 'bg' || kind === 'image' || kind === 'portrait') {
          const u = mediaOf(id).url;
          if (u) images.get(u);
        }
      }
    }
  };

  const images = new ImageCache(host, () => draw());

  // 触摸命中检测（后绘制的热区优先响应）
  host.onTouchEnd((e) => {
    const touch = e.changedTouches?.[0] ?? e.touches?.[0];
    if (!touch) return;
    const tx = touch.clientX;
    const ty = touch.clientY;
    for (let i = hitboxes.length - 1; i >= 0; i--) {
      const box = hitboxes[i];
      if (box && tx >= box.x && tx <= box.x + box.w && ty >= box.y && ty <= box.y + box.h) {
        box.onTap();
        return;
      }
    }
  });

  // 前后台生命周期：切后台自动暂停音视频与倒计时
  host.onHide?.(() => {
    hidden = true;
    bgmAudio?.pause();
    activeVideo?.pause();
  });
  host.onShow?.(() => {
    hidden = false;
    lastTickAt = Date.now();
    if (session.getSnapshot().profile.settings.sound) bgmAudio?.play();
    void activeVideo?.play();
    draw();
  });

  // 限时选择倒计时心跳（100ms）
  setInterval(() => {
    const now = Date.now();
    const dt = now - lastTickAt;
    lastTickAt = now;
    if (hidden || panel !== 'none' || timerLeftMs === null || !timerKey) return;
    const snap = session.getSnapshot();
    const choosing = !!(snap.pending && 'options' in snap.pending && !snap.advancing);
    if (!choosing) return;
    const timing = 'options' in snap.pending ? snap.pending.timing : undefined;
    const videoUrl = snap.scene.video ? mediaOf(snap.scene.video.asset).url : null;
    const gated = !!timing?.video && !!videoUrl && snap.scene.video?.loop === false;
    if (gated && revealedKey !== timerKey) return;

    timerLeftMs = Math.max(0, timerLeftMs - dt);
    if (timerLeftMs <= 0 && timerFiredKey !== timerKey) {
      timerFiredKey = timerKey;
      actAndRedraw({ t: 'timeout' });
    } else {
      draw();
    }
  }, 100);

  syncMediaAndTimer();
  draw();
  return session;
}
