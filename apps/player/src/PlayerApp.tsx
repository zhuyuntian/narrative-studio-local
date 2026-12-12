import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Action } from '@studio/kernel';
import {
  GameServerClient,
  RemoteSyncStore,
  resolveMedia,
  RuntimeSession,
  type BootstrapResponse,
  type ExportBundle,
  type PlayerSettings,
  type ResolvedMedia,
  type SessionSnapshot,
} from '@studio/runtime';
import { createFetchTransport, createWebAdapter, getDesktopCapabilities } from './web-adapter.ts';

function useStageSize(screen: { width: number; height: number }) {
  const compute = useCallback(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ratio = screen.width / screen.height;
    if (vw / vh > ratio) {
      return { width: Math.round(vh * ratio), height: vh };
    }
    return { width: vw, height: Math.round(vw / ratio) };
  }, [screen.width, screen.height]);

  const [size, setSize] = useState(compute);
  useEffect(() => {
    const onResize = () => setSize(compute());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [compute]);
  return size;
}

function MissingCard({ label, asset, info }: { label: string; asset: string; info: ResolvedMedia }) {
  const title = info.placeholder ? `占位${label} · ${info.name || asset}` : `［${label}］${info.name || asset}`;
  return (
    <div className="stage-missing">
      <div className="stage-missing-card">
        <div className="stage-missing-title">{title}</div>
        {info.note && <div className="stage-missing-desc">{info.note}</div>}
      </div>
    </div>
  );
}

export function PlayerApp() {
  const [session, setSession] = useState<RuntimeSession | null>(null);
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [maintenance, setMaintenance] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [choiceStatToast, setChoiceStatToast] = useState<string | null>(null);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [dynamicRemoteBase, setDynamicRemoteBase] = useState<string | undefined>(undefined);
  const [serverClient, setServerClient] = useState<GameServerClient | null>(null);
  const [pendingLoginBundle, setPendingLoginBundle] = useState<{
    bundle: ExportBundle;
    client: GameServerClient;
    boot: BootstrapResponse | null;
  } | null>(null);
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [entitlementVer, setEntitlementVer] = useState(0);
  const [started, setStarted] = useState(false);
  const [videoBuffering, setVideoBuffering] = useState(false);
  const [panel, setPanel] = useState<'none' | 'chapters' | 'settings' | 'history'>('none');
  const [treeChapterId, setTreeChapterId] = useState<string | null>(null);
  const [focusedChoice, setFocusedChoice] = useState(0);
  const preloadedRef = useRef<Set<string>>(new Set());
  const unlockedAchRef = useRef<Set<string>>(new Set());
  const reportedEndsRef = useRef<Set<string>>(new Set());
  const reportedChaptersRef = useRef<Set<string>>(new Set());

  const localAdapter = useMemo(() => createWebAdapter(), []);
  const desktop = useMemo(() => getDesktopCapabilities(), []);

  const finalizeSession = useCallback(
    async (exportBundle: ExportBundle, client: GameServerClient | null, boot: BootstrapResponse | null) => {
      const cfg = window.STUDIO_CONFIG;
      const remoteBase = boot?.mediaBase || cfg?.mediaBase;
      if (remoteBase) setDynamicRemoteBase(remoteBase);

      if (client) {
        await client.getEntitlements().catch(() => undefined);
        if (boot?.mediaAuthRequired) {
          const remotePaths = Object.values(exportBundle.media.entries)
            .filter((e) => e.delivery === 'remote' && e.status !== 'placeholder')
            .map((e) => e.file);
          if (remotePaths.length > 0) {
            const urls = await client.signMedia(remotePaths).catch(() => ({}));
            setSignedUrls(urls);
          }
        }
      }

      const useCloud = client && cfg?.enableCloudSave !== false;
      const store = useCloud
        ? new RemoteSyncStore(localAdapter.store, client, exportBundle.contentHash)
        : localAdapter.store;
      const finalAdapter = createWebAdapter({ store, ...(remoteBase ? { remoteBase } : {}) });
      const opened = await RuntimeSession.open(exportBundle, finalAdapter);
      const initialSnap = opened.getSnapshot();
      for (const e of initialSnap.profile.explored.ends) reportedEndsRef.current.add(e);
      for (const c of initialSnap.profile.clearedChapters) reportedChaptersRef.current.add(c);
      if (client && cfg?.enableTelemetry !== false) {
        void client
          .sendEvents([
            {
              type: 'session_start',
              key: exportBundle.meta.id,
              contentHash: exportBundle.contentHash,
              at: new Date().toISOString(),
            },
          ])
          .catch(() => undefined);
      }
      setServerClient(client);
      setPendingLoginBundle(null);
      setSession(opened);
      setSnap(initialSnap);
    },
    [localAdapter],
  );

  useEffect(() => {
    let active = true;
    const cfg = window.STUDIO_CONFIG;
    const bundleUrl = cfg?.bundleUrl ?? './bundle.json';
    void (async () => {
      try {
        const res = await fetch(bundleUrl, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`加载内容包失败（HTTP ${res.status}）`);
        const exportBundle = (await res.json()) as ExportBundle;
        document.title = exportBundle.meta.name || '叙事工坊';
        if (!active) return;

        if (!cfg?.apiBase) {
          await finalizeSession(exportBundle, null, null);
          return;
        }

        const client = new GameServerClient({
          apiBase: cfg.apiBase,
          gameId: cfg.gameId || exportBundle.meta.id,
          transport: createFetchTransport(),
          nowMs: () => Date.now(),
          tokenStore: localAdapter.store,
        });

        let boot: BootstrapResponse | null = null;
        try {
          boot = await client.bootstrap();
        } catch {
          // 游戏运行服暂时不可达时降级本地模式，不阻断单机游玩
        }
        if (!active) return;

        if (boot?.maintenance) {
          setMaintenance(boot.maintenanceMessage || '服务器正在维护中，请稍后再试。');
          return;
        }
        if (boot?.announcement) setAnnouncement(boot.announcement);

        const restored = await client.restoreAuth();
        if (!restored) {
          if (cfg.authMode === 'account') {
            setPendingLoginBundle({ bundle: exportBundle, client, boot });
            return;
          }
          const deviceId = await client.getOrCreateDeviceId(localAdapter.newSeed);
          await client.login({ provider: 'guest', deviceId }).catch(() => undefined);
        }
        if (!active) return;
        await finalizeSession(exportBundle, client, boot);
      } catch (e) {
        if (!active) return;
        setLoadError((e as Error).message || '加载游戏失败');
      }
    })();
    return () => {
      active = false;
    };
  }, [localAdapter, finalizeSession]);

  const refresh = useCallback((s: RuntimeSession) => setSnap(s.getSnapshot()), []);

  const act = useCallback(
    (action: Action) => {
      if (!session) return;
      const beforePending = session.getSnapshot().state.pending;
      void session.act(action).then(() => {
        const nextSnap = session.getSnapshot();
        setSnap(nextSnap);
        const cfg = window.STUDIO_CONFIG;
        if (serverClient && cfg?.enableTelemetry !== false) {
          if (action.t === 'choose' && beforePending?.kind === 'choice') {
            const key = `${beforePending.flowId}/${beforePending.nodeId}`;
            void serverClient
              .sendEvents([
                {
                  type: 'choice',
                  key,
                  optionIndex: action.index,
                  contentHash: session.exportBundle.contentHash,
                  at: new Date().toISOString(),
                },
              ])
              .then(() => serverClient.getChoiceStats(key))
              .then((stats) => {
                if (!stats || stats.total <= 0) return;
                const count = stats.options[String(action.index)] ?? 0;
                const pct = Math.round((count / stats.total) * 100);
                setChoiceStatToast(`全服 ${pct}% 的玩家也选择了这一项（共 ${stats.total} 人）`);
              })
              .catch(() => undefined);
          }
          for (const endKey of nextSnap.profile.explored.ends) {
            if (!reportedEndsRef.current.has(endKey)) {
              reportedEndsRef.current.add(endKey);
              void serverClient
                .sendEvents([
                  {
                    type: 'ending',
                    key: endKey,
                    contentHash: session.exportBundle.contentHash,
                    at: new Date().toISOString(),
                  },
                ])
                .catch(() => undefined);
            }
          }
          for (const chId of nextSnap.profile.clearedChapters) {
            if (!reportedChaptersRef.current.has(chId)) {
              reportedChaptersRef.current.add(chId);
              void serverClient
                .sendEvents([
                  {
                    type: 'chapter_clear',
                    key: chId,
                    contentHash: session.exportBundle.contentHash,
                    at: new Date().toISOString(),
                  },
                ])
                .catch(() => undefined);
            }
          }
        }
      });
    },
    [session, serverClient],
  );

  useEffect(() => {
    if (!choiceStatToast) return;
    const id = window.setTimeout(() => setChoiceStatToast(null), 3500);
    return () => window.clearTimeout(id);
  }, [choiceStatToast]);

  const updateSettings = useCallback(
    (patch: Partial<PlayerSettings>) => {
      if (!session) return;
      void session.updateSettings(patch).then(() => refresh(session));
    },
    [session, refresh],
  );

  const screen = session?.exportBundle.meta.screen ?? { width: 1280, height: 720 };
  const stageSize = useStageSize(screen);
  const fontSize = Math.max(10, (Math.min(stageSize.width, stageSize.height) * 16) / 360);

  const mediaOf = useCallback(
    (id: string): ResolvedMedia => {
      if (!session) return { url: null };
      const remoteBase = dynamicRemoteBase ?? localAdapter.remoteBase;
      return resolveMedia(session.exportBundle, id, {
        ...(localAdapter.bundledBase ? { bundledBase: localAdapter.bundledBase } : {}),
        ...(remoteBase ? { remoteBase } : {}),
        signedUrls,
      });
    },
    [session, localAdapter, dynamicRemoteBase, signedUrls],
  );

  const scene = snap?.scene;
  const view = snap?.pending;
  const settings = snap?.profile.settings;
  const sound = settings?.sound ?? true;
  const bgmVolume = settings?.bgmVolume ?? 0.6;
  const timerMode = settings?.timerMode ?? 'normal';

  const choosing = !!(view && 'options' in view && !snap?.advancing);
  const timing = choosing && view && 'options' in view ? view.timing : undefined;
  const timingKey = timing?.key ?? null;
  const choiceOptions = choosing && view && 'options' in view ? view.options : null;

  // 切换选项节点时重置焦点到第 1 项（供键盘与手柄/Steam Deck 导航）
  useEffect(() => {
    setFocusedChoice(0);
  }, [timingKey, choiceOptions?.length]);

  // Steam 成就自动解锁：监测已达成结局与已通关章节，对照 bundle.steam.achievements 触发 Steamworks IPC
  useEffect(() => {
    const map = session?.exportBundle.steam?.achievements;
    if (!map || !snap) return;
    const keys = [
      ...snap.profile.explored.ends.map((e) => `end:${e}`),
      ...snap.profile.clearedChapters.map((c) => `chapter:${c}`),
    ];
    for (const k of keys) {
      const apiName = map[k];
      if (!apiName || unlockedAchRef.current.has(apiName)) continue;
      unlockedAchRef.current.add(apiName);
      void desktop.unlockAchievement(apiName);
    }
  }, [session, snap, desktop]);

  const videoInfo = scene?.video ? mediaOf(scene.video.asset) : null;
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const gated = !!timing?.video && !!videoInfo?.url && scene?.video?.loop === false;
  const revealed = !gated || revealedKey === timingKey;
  const reveal = () => setRevealedKey(timingKey);

  // 键盘与手柄（Steam Deck / Xbox / PS）导航：
  // Enter/Space/A 推进或确认当前选项；↑↓/W/S/方向键切换选项；1-9 快捷选；Esc/B 关闭或打开设置；Tab/Y 打开章节菜单；H/L 打开回看
  const navRef = useRef({
    started: false,
    panel,
    advancing: false,
    choosing: false,
    revealed: true,
    finished: false,
    focusedChoice: 0,
    options: null as { action: Action }[] | null,
    usesChapterMenu: false,
    hasRewind: false,
    error: null as string | null,
  });
  navRef.current = {
    started,
    panel,
    advancing: snap?.advancing ?? false,
    choosing,
    revealed,
    finished: !!(view && 'finished' in view),
    focusedChoice,
    options: choiceOptions,
    usesChapterMenu: snap?.usesChapterMenu ?? false,
    hasRewind: !!snap?.rewindBack,
    error: snap?.error ?? null,
  };

  const triggerConfirm = useCallback(() => {
    const n = navRef.current;
    if (n.panel !== 'none') return;
    if (!n.started) {
      setStarted(true);
      return;
    }
    if (n.advancing && !n.error) {
      act({ t: 'advance' });
    } else if (n.choosing && !n.revealed) {
      setRevealedKey(timingKey);
    } else if (n.choosing && n.revealed && n.options && n.options.length > 0) {
      const opt = n.options[Math.min(n.focusedChoice, n.options.length - 1)];
      if (opt) act(opt.action);
    } else if (n.finished && session) {
      if (n.hasRewind) void session.rewindBadEnd().then(() => refresh(session));
      else void session.restart().then(() => refresh(session));
    }
  }, [act, timingKey, session, refresh]);

  const moveFocus = useCallback((delta: number) => {
    const opts = navRef.current.options;
    if (!opts || opts.length === 0 || navRef.current.panel !== 'none') return;
    setFocusedChoice((prev) => (prev + delta + opts.length) % opts.length);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void desktop.toggleFullscreen();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setPanel((p) => (p === 'none' ? 'settings' : 'none'));
        return;
      }
      if ((e.key === 'Tab' || e.key.toLowerCase() === 'm') && navRef.current.usesChapterMenu) {
        e.preventDefault();
        setTreeChapterId(null);
        setPanel((p) => (p === 'chapters' ? 'none' : 'chapters'));
        return;
      }
      if ((e.key.toLowerCase() === 'h' || e.key.toLowerCase() === 'l') && navRef.current.started) {
        e.preventDefault();
        setPanel((p) => (p === 'history' ? 'none' : 'history'));
        return;
      }
      if (navRef.current.panel !== 'none') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerConfirm();
      } else if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') {
        e.preventDefault();
        moveFocus(-1);
      } else if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') {
        e.preventDefault();
        moveFocus(1);
      } else if (/^[1-9]$/.test(e.key) && navRef.current.choosing && navRef.current.revealed) {
        const idx = Number(e.key) - 1;
        const opt = navRef.current.options?.[idx];
        if (opt) {
          e.preventDefault();
          act(opt.action);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [desktop, triggerConfirm, moveFocus, act]);

  // Gamepad API（Steam Deck / 手柄）：仅在检测到手柄时轮询，边沿触发防连点
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    let rafId = 0;
    const prev = { a: false, b: false, y: false, start: false, up: false, down: false };
    const poll = () => {
      const pads = navigator.getGamepads();
      const pad = pads.find((p): p is Gamepad => !!p && p.connected);
      if (pad) {
        const btn = (i: number) => Boolean(pad.buttons[i]?.pressed);
        const axisY = pad.axes[1] ?? 0;
        const cur = {
          a: btn(0),
          b: btn(1),
          y: btn(3) || btn(8),
          start: btn(9),
          up: btn(12) || axisY < -0.6,
          down: btn(13) || axisY > 0.6,
        };
        if (cur.a && !prev.a) triggerConfirm();
        if (cur.b && !prev.b) setPanel('none');
        if (cur.y && !prev.y && navRef.current.usesChapterMenu) {
          setTreeChapterId(null);
          setPanel((p) => (p === 'chapters' ? 'none' : 'chapters'));
        }
        if (cur.start && !prev.start) setPanel((p) => (p === 'settings' ? 'none' : 'settings'));
        if (cur.up && !prev.up) moveFocus(-1);
        if (cur.down && !prev.down) moveFocus(1);
        Object.assign(prev, cur);
      }
      rafId = window.requestAnimationFrame(poll);
    };
    const onConnect = () => {
      if (!rafId) rafId = window.requestAnimationFrame(poll);
    };
    window.addEventListener('gamepadconnected', onConnect);
    if (navigator.getGamepads().some((p) => p?.connected)) onConnect();
    return () => {
      window.removeEventListener('gamepadconnected', onConnect);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [triggerConfirm, moveFocus]);

  const [endedKey, setEndedKey] = useState<number | null>(null);
  const thenAsset = scene?.video?.then && endedKey === scene.video.key ? scene.video.then : null;
  const thenInfo = thenAsset ? mediaOf(thenAsset) : null;

  // 限时选择倒计时（支持玩家在设置里放宽 2 倍或关闭限时，决策 #43）
  const effectiveTimer =
    timing?.timer && timerMode !== 'off' ? timing.timer * (timerMode === 'relaxed' ? 2 : 1) : undefined;
  const [left, setLeft] = useState<{ key: string; ms: number; total: number } | null>(null);
  const firedRef = useRef<string | null>(null);

  useEffect(() => {
    setLeft(
      timingKey && effectiveTimer
        ? { key: timingKey, ms: effectiveTimer * 1000, total: effectiveTimer * 1000 }
        : null,
    );
    firedRef.current = null;
  }, [timingKey, effectiveTimer]);

  const ticking = started && !!left && revealed && panel === 'none';
  useEffect(() => {
    if (!ticking) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      setLeft((l) => (l ? { ...l, ms: Math.max(0, l.ms - dt) } : l));
    }, 100);
    return () => window.clearInterval(id);
  }, [ticking]);

  useEffect(() => {
    if (!left || left.ms > 0 || left.key !== timingKey || firedRef.current === timingKey) return;
    firedRef.current = timingKey;
    act({ t: 'timeout' });
  }, [left, timingKey, act]);

  // 下一幕素材静默预加载（图片用 Image 对象、视频用 preload link，避免公网切幕黑屏）
  useEffect(() => {
    if (!started || !session || !snap?.nextAssetIds.length) return;
    const entries = session.exportBundle.media.entries;
    for (const id of snap.nextAssetIds) {
      const info = mediaOf(id);
      if (!info.url || preloadedRef.current.has(info.url)) continue;
      preloadedRef.current.add(info.url);
      const kind = entries[id]?.kind;
      if (kind === 'video') {
        const link = document.createElement('link');
        link.rel = 'preload';
        link.as = 'video';
        link.href = info.url;
        document.head.appendChild(link);
      } else if (kind === 'bg' || kind === 'image' || kind === 'portrait') {
        const img = new Image();
        img.src = info.url;
      }
    }
  }, [started, session, snap?.nextAssetIds, mediaOf]);

  // 切换视频时重置缓冲态
  useEffect(() => {
    if (!scene?.video) setVideoBuffering(false);
  }, [scene?.video?.key, scene?.video]);

  // BGM（玩家从标题页点「开始/继续」进入后才起播，确保手机浏览器与微信音频已解锁）
  const bgmUrl = scene?.bgm ? mediaOf(scene.bgm).url : null;
  const bgmRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    bgmRef.current?.pause();
    bgmRef.current = null;
    if (!started || !bgmUrl || !sound) return;
    const a = new Audio(bgmUrl);
    a.loop = true;
    a.volume = bgmVolume;
    void a.play().catch(() => undefined);
    bgmRef.current = a;
    return () => a.pause();
  }, [started, bgmUrl, sound, bgmVolume]);

  // 配音
  const line = scene?.text && 'line' in scene.text ? scene.text.line : null;
  const voiceUrl = line?.voice ? mediaOf(line.voice).url : null;
  const textKey = scene?.text?.key ?? -1;
  useEffect(() => {
    if (!started || !voiceUrl || !sound) return;
    const a = new Audio(voiceUrl);
    void a.play().catch(() => undefined);
    return () => a.pause();
  }, [started, voiceUrl, textKey, sound]);

  // 音效
  const sfxUrl = scene?.sfx ? mediaOf(scene.sfx.asset).url : null;
  const sfxKey = scene?.sfx?.key ?? -1;
  useEffect(() => {
    if (!started || !sfxUrl || !sound) return;
    const a = new Audio(sfxUrl);
    void a.play().catch(() => undefined);
    return () => a.pause();
  }, [started, sfxUrl, sfxKey, sound]);

  if (maintenance) {
    return (
      <div className="status-screen">
        <h2>服务器维护中</h2>
        <p>{maintenance}</p>
      </div>
    );
  }
  if (pendingLoginBundle) {
    return (
      <div className="status-screen">
        <h2>{pendingLoginBundle.bundle.meta.name}</h2>
        <p style={{ opacity: 0.75, fontSize: '0.9rem' }}>请登录以同步云存档与游玩权益</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', width: '100%', maxWidth: '280px' }}>
          <input
            value={loginUser}
            onChange={(e) => setLoginUser(e.target.value)}
            placeholder="账号"
            style={{ padding: '0.55rem 0.75rem', borderRadius: '6px', border: '1px solid #444', background: '#181820', color: '#fff' }}
          />
          <input
            type="password"
            value={loginPass}
            onChange={(e) => setLoginPass(e.target.value)}
            placeholder="密码"
            style={{ padding: '0.55rem 0.75rem', borderRadius: '6px', border: '1px solid #444', background: '#181820', color: '#fff' }}
          />
          {loginErr && <p style={{ color: '#f87171', fontSize: '0.82rem' }}>{loginErr}</p>}
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setLoginErr(null);
              void pendingLoginBundle.client
                .login({ provider: 'account', username: loginUser.trim(), password: loginPass })
                .then(() => finalizeSession(pendingLoginBundle.bundle, pendingLoginBundle.client, pendingLoginBundle.boot))
                .catch((e: Error) => setLoginErr(e.message));
            }}
          >
            登录并开始
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setLoginErr(null);
              void pendingLoginBundle.client
                .getOrCreateDeviceId(localAdapter.newSeed)
                .then((deviceId) => pendingLoginBundle.client.login({ provider: 'guest', deviceId }))
                .then(() => finalizeSession(pendingLoginBundle.bundle, pendingLoginBundle.client, pendingLoginBundle.boot))
                .catch((e: Error) => setLoginErr(e.message));
            }}
          >
            游客体验
          </button>
        </div>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="status-screen">
        <h2>无法启动游戏</h2>
        <p>{loadError}</p>
      </div>
    );
  }
  if (!session || !snap || !scene || !view) {
    return (
      <div className="status-screen">
        <p>正在加载……</p>
      </div>
    );
  }

  const bgInfo = scene.background ? mediaOf(scene.background) : null;
  const imgInfo = scene.image ? mediaOf(scene.image) : null;
  const coverInfo = session.exportBundle.meta.coverAsset ? mediaOf(session.exportBundle.meta.coverAsset) : null;
  const portraitInfo = line?.portrait && !scene.video ? mediaOf(line.portrait) : null;
  const canClickStage = started && ((snap.advancing && !snap.error) || (choosing && !revealed));

  const onStageClick = () => {
    if (!started || panel !== 'none') return;
    if (snap.advancing && !snap.error) act({ t: 'advance' });
    else if (choosing && !revealed) reveal();
  };

  return (
    <div className="player-viewport">
      <div
        className={`player-stage${canClickStage ? ' clickable' : ''}`}
        style={{ width: stageSize.width, height: stageSize.height, fontSize }}
        onClick={onStageClick}
      >
        {bgInfo?.url && <img src={bgInfo.url} alt="" className="stage-layer-cover" />}
        {scene.background && bgInfo && !bgInfo.url && !scene.video && !scene.image && (
          <MissingCard label="背景" asset={scene.background} info={bgInfo} />
        )}

        {imgInfo?.url && <img src={imgInfo.url} alt="" className="stage-layer-contain" />}
        {scene.image && imgInfo && !imgInfo.url && !scene.video && (
          <MissingCard label="图片" asset={scene.image} info={imgInfo} />
        )}

        {started &&
          scene.video &&
          (thenAsset ? (
            thenInfo?.url ? (
              <video
                key={`${scene.video.key}-then`}
                src={thenInfo.url}
                autoPlay
                playsInline
                loop
                muted={!sound}
                className="stage-layer-contain"
                onLoadStart={() => setVideoBuffering(true)}
                onWaiting={() => setVideoBuffering(true)}
                onCanPlay={() => setVideoBuffering(false)}
                onPlaying={() => setVideoBuffering(false)}
                onError={() => setVideoBuffering(false)}
              />
            ) : (
              <MissingCard label="视频" asset={thenAsset} info={thenInfo ?? { url: null }} />
            )
          ) : videoInfo?.url ? (
            <video
              key={scene.video.key}
              src={videoInfo.url}
              autoPlay
              playsInline
              loop={scene.video.loop}
              muted={!sound}
              className="stage-layer-contain"
              onLoadStart={() => setVideoBuffering(true)}
              onWaiting={() => setVideoBuffering(true)}
              onCanPlay={() => setVideoBuffering(false)}
              onPlaying={() => setVideoBuffering(false)}
              onError={() => setVideoBuffering(false)}
              onTimeUpdate={(e) => {
                const at = timing?.video?.appearAt;
                if (gated && !revealed && at !== undefined && e.currentTarget.currentTime >= at) reveal();
              }}
              onEnded={() => {
                setVideoBuffering(false);
                if (gated && !revealed) reveal();
                if (scene.video?.then) setEndedKey(scene.video.key);
              }}
            />
          ) : (
            <MissingCard label="视频" asset={scene.video.asset} info={videoInfo ?? { url: null }} />
          ))}

        {started && videoBuffering && <div className="stage-buffering">正在缓冲视频……</div>}

        {started && portraitInfo?.url && <img src={portraitInfo.url} alt="" className="stage-portrait" />}

        {!started && (
          <>
            {coverInfo?.url && <img src={coverInfo.url} alt="" className="stage-layer-cover" />}
            <div className="stage-title-screen" onClick={(e) => e.stopPropagation()}>
              <div className="title-heading">{session.exportBundle.meta.name}</div>
              <div className="title-meta">
                v{session.exportBundle.meta.version}
                {snap.exploration.totalEnds > 0
                  ? ` · 已探索结局 ${snap.exploration.exploredEnds}/${snap.exploration.totalEnds}`
                  : ''}
              </div>
              <div className="title-actions">
                <button type="button" className="btn-primary" onClick={() => setStarted(true)}>
                  {snap.state.actionCount > 0 ? '继续游戏' : '开始游戏'}
                </button>
                {snap.usesChapterMenu && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setStarted(true);
                      setTreeChapterId(null);
                      setPanel('chapters');
                    }}
                  >
                    章节选择
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => setPanel('settings')}>
                  游戏设置
                </button>
              </div>
            </div>
          </>
        )}

        {started && (
          <div className="stage-hud" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="hud-btn"
              onClick={() => setPanel(panel === 'history' ? 'none' : 'history')}
            >
              回看
            </button>
            {snap.usesChapterMenu && (
              <button
                type="button"
                className="hud-btn"
                onClick={() => {
                  setTreeChapterId(null);
                  setPanel(panel === 'chapters' ? 'none' : 'chapters');
                }}
              >
                章节
              </button>
            )}
            <button type="button" className="hud-btn" onClick={() => void desktop.toggleFullscreen()}>
              全屏
            </button>
            <button
              type="button"
              className="hud-btn"
              onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}
            >
              设置
            </button>
          </div>
        )}

        {(snap.notice || announcement || choiceStatToast) && (
          <div className="stage-notice" onClick={(e) => e.stopPropagation()}>
            <span>{snap.notice?.message ?? choiceStatToast ?? announcement}</span>
            <button
              type="button"
              className="hud-btn"
              onClick={() => {
                if (snap.notice) {
                  session.dismissNotice();
                  refresh(session);
                } else if (choiceStatToast) {
                  setChoiceStatToast(null);
                } else {
                  setAnnouncement(null);
                }
              }}
            >
              知道了
            </button>
          </div>
        )}

        {started && scene.text && !choosing && (
          <div className="stage-dialogue">
            {line && <div className="stage-speaker">{line.speaker}</div>}
            <div className={`stage-text${line ? '' : ' narration'}`}>
              {line ? line.text : 'narration' in scene.text ? scene.text.narration : ''}
            </div>
            {snap.advancing && <div className="stage-next">▼</div>}
          </div>
        )}

        {started && choosing && revealed && 'options' in view && (
          <div className="stage-choices" onClick={(e) => e.stopPropagation()}>
            {left && (
              <div className="stage-timer">
                <div className="stage-timer-track">
                  <div
                    className={`stage-timer-bar${left.ms < left.total * 0.3 ? ' urgent' : ''}`}
                    style={{ width: `${(left.ms / left.total) * 100}%` }}
                  />
                </div>
                <span className="stage-timer-text">{Math.ceil(left.ms / 1000)} 秒</span>
              </div>
            )}
            {view.prompt && <div className="stage-prompt">{view.prompt}</div>}
            {view.options.map((o, i) => (
              <button
                key={i}
                type="button"
                className={`choice-btn${i === focusedChoice ? ' focused' : ''}`}
                onMouseEnter={() => setFocusedChoice(i)}
                onClick={() => act(o.action)}
              >
                {o.label}
                {o.hint && <span className="choice-hint">{o.hint}</span>}
              </button>
            ))}
          </div>
        )}

        {started && 'finished' in view && (
          <div className="stage-finish" onClick={(e) => e.stopPropagation()}>
            <div className="finish-title">{snap.rewindBack ? '失败了' : '周目结束'}</div>
            {snap.rewindBack && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => void session.rewindBadEnd().then(() => refresh(session))}
              >
                {snap.rewindBack.label}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void session.restart().then(() => refresh(session))}
            >
              再玩一次
            </button>
          </div>
        )}

        {snap.error && (
          <div className="stage-finish" onClick={(e) => e.stopPropagation()}>
            <div className="finish-title">运行出错</div>
            <p style={{ fontSize: '0.8em', opacity: 0.85 }}>{snap.error}</p>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void session.restart().then(() => refresh(session))}
            >
              重新开始
            </button>
          </div>
        )}

        {panel === 'history' && (
          <div className="stage-overlay" onClick={(e) => e.stopPropagation()}>
            <div className="overlay-head">
              <div className="overlay-title">剧情回看（共 {snap.history.length} 条 · 只读）</div>
              <button type="button" className="hud-btn" onClick={() => setPanel('none')}>
                关闭
              </button>
            </div>
            <div className="overlay-body">
              {snap.history.length === 0 ? (
                <div style={{ opacity: 0.65 }}>暂无对话记录</div>
              ) : (
                [...snap.history].reverse().map((h, i) => (
                  <div key={i} className="history-item">
                    {h.kind === 'choice' ? (
                      <span className="history-choice">已选：{h.text}</span>
                    ) : h.kind === 'line' ? (
                      <>
                        <div className="stage-speaker" style={{ marginBottom: 0 }}>
                          {h.speaker}
                        </div>
                        <div>{h.text}</div>
                      </>
                    ) : (
                      <div style={{ opacity: 0.8, fontStyle: 'italic' }}>{h.text}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {panel === 'chapters' && (
          <div className="stage-overlay" onClick={(e) => e.stopPropagation()}>
            <div className="overlay-head">
              <div className="overlay-title">
                {treeChapterId ? '章节剧情树' : `章节选择（探索结局 ${snap.exploration.exploredEnds}/${snap.exploration.totalEnds}）`}
              </div>
              <div style={{ display: 'flex', gap: '0.4em' }}>
                {treeChapterId && (
                  <button type="button" className="hud-btn" onClick={() => setTreeChapterId(null)}>
                    返回章节
                  </button>
                )}
                <button type="button" className="hud-btn" onClick={() => setPanel('none')}>
                  关闭
                </button>
              </div>
            </div>
            <div className="overlay-body">
              {!treeChapterId
                ? snap.chapters.map((ch) => {
                    const entitled =
                      !serverClient ||
                      entitlementVer < 0 ||
                      serverClient.isChapterEntitled(ch.id, window.STUDIO_CONFIG?.freeChapters);
                    return (
                      <div key={ch.id} className={`overlay-card${ch.unlocked ? '' : ' locked'}`}>
                        <div className="overlay-row">
                          <strong>{ch.label}</strong>
                          <span style={{ opacity: 0.7 }}>
                            {!entitled ? '需解锁' : ch.cleared ? '已通关' : ch.unlocked ? '已解锁' : '未解锁'}
                          </span>
                        </div>
                        {ch.summary && <div style={{ opacity: 0.75 }}>{ch.summary}</div>}
                        {ch.unlocked && (
                          <div className="overlay-row" style={{ marginTop: '0.25em' }}>
                            {entitled ? (
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => {
                                  void session.startChapter(ch.id).then(() => {
                                    refresh(session);
                                    setPanel('none');
                                  });
                                }}
                              >
                                从本章开始{ch.overwrites ? '（会覆盖后续进度）' : ''}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn-primary"
                                onClick={() => {
                                  if (!serverClient) return;
                                  void serverClient
                                    .createChapterOrder(ch.id, localAdapter.name)
                                    .then(() => setEntitlementVer((v) => v + 1))
                                    .catch(() => undefined);
                                }}
                              >
                                购买并解锁本章
                              </button>
                            )}
                            {entitled && snap.rewindEnabled && (
                              <button type="button" className="hud-btn" onClick={() => setTreeChapterId(ch.id)}>
                                剧情树
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                : session.chapterTree(treeChapterId).map((sec) => {
                    const jumpable = session.canJumpInChapter(treeChapterId);
                    return (
                      <div key={sec.id} className="overlay-card">
                        <strong>{sec.label}</strong>
                        {sec.choices.map((c) => (
                          <div key={c.key} className="overlay-row" style={{ paddingLeft: '0.5em' }}>
                            <span>
                              {c.prompt}（已探索 {c.options.filter((o) => o.explored).length}/{c.options.length}）
                            </span>
                            {c.reached && jumpable && (
                              <button
                                type="button"
                                className="hud-btn"
                                onClick={() => {
                                  void session.jumpToChoice(treeChapterId, c.key).then(() => {
                                    refresh(session);
                                    setPanel('none');
                                  });
                                }}
                              >
                                从这里重选
                              </button>
                            )}
                          </div>
                        ))}
                        {sec.ends.map((end) => (
                          <div key={end.key} style={{ paddingLeft: '0.5em', opacity: end.reached ? 1 : 0.5 }}>
                            结局：{end.reached || snap.rewindUnexplored === 'text' ? end.title : '？？？'}
                          </div>
                        ))}
                      </div>
                    );
                  })}
            </div>
          </div>
        )}

        {panel === 'settings' && (
          <div className="stage-overlay" onClick={(e) => e.stopPropagation()}>
            <div className="overlay-head">
              <div className="overlay-title">游戏设置</div>
              <button type="button" className="hud-btn" onClick={() => setPanel('none')}>
                关闭
              </button>
            </div>
            <div className="overlay-body">
              <div className="overlay-card">
                <div className="overlay-row">
                  <span>声音开关</span>
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={() => updateSettings({ sound: !sound })}
                  >
                    {sound ? '已开启' : '已静音'}
                  </button>
                </div>
                <div className="overlay-row">
                  <span>背景音乐音量</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={bgmVolume}
                    onChange={(e) => updateSettings({ bgmVolume: Number(e.target.value) })}
                  />
                </div>
              </div>
              <div className="overlay-card">
                <div className="overlay-row">
                  <span>限时选择辅助</span>
                  <div style={{ display: 'flex', gap: '0.35em' }}>
                    {(
                      [
                        ['normal', '正常'],
                        ['relaxed', '放宽（2倍）'],
                        ['off', '关闭限时'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={timerMode === mode ? 'btn-primary' : 'hud-btn'}
                        onClick={() => updateSettings({ timerMode: mode })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {serverClient && (
                <div className="overlay-card">
                  <div className="overlay-row">
                    <span>
                      云端账号：{serverClient.getPlayer()?.nickname ?? '未登录'}（{serverClient.getPlayer()?.provider ?? '离线'}）
                    </span>
                    <button
                      type="button"
                      className="hud-btn"
                      onClick={() => {
                        void serverClient.clearAuth().then(() => window.location.reload());
                      }}
                    >
                      退出登录
                    </button>
                  </div>
                </div>
              )}
              {desktop.isDesktop && (
                <div className="overlay-card">
                  <div className="overlay-row">
                    <span>桌面客户端</span>
                    <div style={{ display: 'flex', gap: '0.35em' }}>
                      <button type="button" className="hud-btn" onClick={() => void desktop.toggleFullscreen()}>
                        切换全屏（F11）
                      </button>
                      <button type="button" className="btn-secondary" onClick={() => void desktop.quit()}>
                        退出游戏
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <div className="overlay-card" style={{ opacity: 0.75 }}>
                <div>
                  {session.exportBundle.meta.name} · v{session.exportBundle.meta.version}
                </div>
                <div>
                  探索度：选项 {snap.exploration.exploredOptions}/{snap.exploration.totalOptions} · 结局{' '}
                  {snap.exploration.exploredEnds}/{snap.exploration.totalEnds}
                </div>
                <div style={{ fontFamily: 'monospace', fontSize: '0.85em' }}>
                  内容指纹：{session.exportBundle.contentHash.slice(0, 16)}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
