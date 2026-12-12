/**
 * 试玩页的模拟客户端：一个可拖动、可缩放的浮动窗口，宽高比照工程的画面尺寸。
 * 画面由试玩记录推出来（背景、图片、视频、立绘、台词），操作和下方的按钮是同一套，
 * 点画面 = 继续，选项直接点。窗口位置、大小、声音开关记在本机浏览器里。
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { GripHorizontal, Pause, Play, RotateCcw, Undo2, Volume2, VolumeX, X } from 'lucide-react';
import type { Action } from '@studio/kernel';
import { cn } from '@studio/ui/lib/utils';
import type { PlayView, Scene } from '../model/play.ts';
import type { Screen } from '../model/screen.ts';

interface Box {
  x: number;
  y: number;
  /** 画面宽度（像素），高度按比例算 */
  w: number;
  sound: boolean;
}

const TITLE_H = 32;
const MIN_W = 180;

function loadBox(key: string, screen: Screen, anchor: 'left' | 'right'): Box {
  const portrait = screen.height > screen.width;
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  // 默认：竖屏占可用高度，横屏 560 宽；right 放在右侧面板左边，left 放在左侧列表右边（画布页右边是属性面板）
  const w = Math.round(portrait ? Math.min(400, ((vh - 160) * screen.width) / screen.height) : Math.min(560, vw / 2));
  const x = anchor === 'left' ? 300 : Math.max(16, vw - 320 - w - 32);
  const fallback: Box = { x, y: 72, w: Math.max(MIN_W, w), sound: true };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Box> | null;
    if (!saved) return fallback;
    return {
      x: typeof saved.x === 'number' ? saved.x : fallback.x,
      y: typeof saved.y === 'number' ? saved.y : fallback.y,
      w: typeof saved.w === 'number' ? Math.max(MIN_W, saved.w) : fallback.w,
      sound: typeof saved.sound === 'boolean' ? saved.sound : true,
    };
  } catch {
    return fallback;
  }
}

/** 让标题栏始终留在窗口里，拖不丢 */
function clamp(box: Box): Box {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(box.w, vw - 16);
  return {
    ...box,
    w,
    x: Math.min(Math.max(box.x, 80 - w), vw - 80),
    y: Math.min(Math.max(box.y, 0), vh - TITLE_H),
  };
}

export interface ClientControls {
  /** 等待玩家时的操作；null 表示还没开始或出错 */
  view: PlayView | null;
  advancing: boolean;
  error: string | null;
  act(action: Action, label: string): void;
  restart(): void;
  /** 周目结束后能回到之前的选择（回溯模块的坏结局） */
  back?: { label: string; run(): void } | null;
}

export function ClientWindow({
  screen,
  title,
  storageKey,
  scene,
  media,
  controls,
  actions,
  overlay,
  anchor = 'right',
  onClose,
}: {
  screen: Screen;
  title: string;
  storageKey: string;
  scene: Scene;
  media: (id: string) => StageMedia;
  controls: ClientControls;
  /** 标题栏上额外的按钮 */
  actions?: ReactNode;
  /** 盖在画面上的一层（如章节菜单） */
  overlay?: ReactNode;
  /** 第一次打开时放在哪边 */
  anchor?: 'left' | 'right';
  onClose(): void;
}) {
  const [box, setBox] = useState<Box>(() => loadBox(storageKey, screen, anchor));
  const h = Math.round((box.w * screen.height) / screen.width);
  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(box));
  }, [storageKey, box]);
  // 浏览器窗口变小后把它拉回来
  useEffect(() => {
    const onResize = () => setBox((b) => clamp(b));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  /** 拖标题栏移动、拖右下角缩放 */
  const startDrag = (e: ReactPointerEvent, mode: 'move' | 'resize') => {
    if (e.button !== 0) return;
    if (mode === 'move' && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const px = e.clientX;
    const py = e.clientY;
    const start: Box = { x: box.x, y: box.y, w: box.w, sound: box.sound };
    const ratio = screen.width / screen.height;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - px;
      const dy = ev.clientY - py;
      if (mode === 'move') setBox(clamp({ ...start, x: start.x + dx, y: start.y + dy }));
      else {
        const maxW = Math.min(window.innerWidth - start.x - 8, (window.innerHeight - start.y - TITLE_H - 8) * ratio);
        const w = Math.round(Math.max(MIN_W, Math.min(maxW, start.w + Math.max(dx, dy * ratio))));
        setBox({ ...start, w });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className="client-window fixed z-40 flex flex-col overflow-hidden rounded-lg border bg-background shadow-2xl"
      style={{ left: box.x, top: box.y, width: box.w }}
    >
      <div
        className="flex shrink-0 cursor-move items-center gap-1.5 border-b bg-muted/60 px-2 text-xs select-none"
        style={{ height: TITLE_H }}
        onPointerDown={(e) => startDrag(e, 'move')}
        title="拖动移动窗口"
      >
        <GripHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">{title}</span>
        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
          {screen.width}×{screen.height}
        </span>
        <span className="flex-1" />
        {actions}
        <button
          type="button"
          className="rounded p-1 hover:bg-background"
          title={box.sound ? '关掉声音' : '打开声音'}
          onClick={() => setBox({ ...box, sound: !box.sound })}
        >
          {box.sound ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
        </button>
        <button type="button" className="rounded p-1 hover:bg-background" title="收起窗口" onClick={onClose}>
          <X className="size-3.5" />
        </button>
      </div>
      <Stage
        width={box.w}
        height={h}
        scene={scene}
        media={media}
        controls={controls}
        sound={box.sound}
        overlay={overlay}
      />
      <div
        className="client-resize absolute right-0 bottom-0 size-4 cursor-nwse-resize"
        onPointerDown={(e) => startDrag(e, 'resize')}
        title="拖动缩放（保持比例）"
      />
    </div>
  );
}

/** 素材的预览地址；没有文件时 note 说明是占位（带描述）还是缺文件 */
export interface StageMedia {
  name?: string;
  url: string | null;
  note?: string;
  placeholder?: boolean;
}

/**
 * 没有文件的画面素材：占位素材显示成一块占位画面（写着类型和描述），缺文件的写明缺什么。
 * full：铺满画面（背景、视频）；否则居中一块（图片）
 */
function Missing({ label, asset, info, full }: { label: string; asset: string; info: StageMedia; full?: boolean }) {
  const kind = info.placeholder ? `占位${label} · ${info.name || asset}` : `［${label}］${info.name || asset}`;
  const desc = info.placeholder ? (info.note ?? '').replace(/^占位：?/, '') : (info.note ?? '');
  return (
    <div
      className={cn(
        'client-missing pointer-events-none absolute flex items-start justify-center',
        full
          ? 'inset-0 bg-gradient-to-b from-neutral-700/80 to-neutral-900/90'
          : 'inset-x-[12%] top-[14%] bottom-[38%]',
      )}
    >
      <div
        className={cn(
          'mt-[12%] flex max-w-[86%] flex-col items-center gap-[0.25em] rounded-[0.5em] border border-dashed border-white/35 bg-black/30 px-[0.9em] py-[0.5em] text-center',
          !full && 'mt-0 size-full justify-center',
        )}
      >
        <span className="text-[0.75em] font-medium text-white/85">
          {label === '视频' && '▶ '}
          {kind}
        </span>
        {desc && <span className="text-[0.7em] leading-snug text-white/65">{desc}</span>}
        {info.placeholder && <span className="font-mono text-[0.6em] text-white/40">{asset}</span>}
      </div>
    </div>
  );
}

/** 没有文件的声音怎么写：占位写描述，缺文件写编号和原因 */
const soundText = (asset: string, info: StageMedia) => {
  const desc = (info.note ?? '').replace(/^占位：?/, '');
  return info.placeholder
    ? `${info.name || asset}${desc ? ` · ${desc}` : ''}`
    : `${info.name || asset}（${info.note ?? ''}）`;
};

/** 没有文件的声音（音乐、音效）：画面左上角的小标签 */
function SoundTag({ label, asset, info }: { label: string; asset: string; info: StageMedia }) {
  return (
    <span className="max-w-full truncate rounded-[0.4em] bg-black/55 px-[0.5em] py-[0.15em] text-[0.62em] text-white/80">
      ♪ {info.placeholder ? `占位${label}` : label}：{soundText(asset, info)}
    </span>
  );
}

function Stage({
  width,
  height,
  scene,
  media,
  controls,
  sound,
  overlay,
}: {
  overlay?: ReactNode;
  width: number;
  height: number;
  scene: Scene;
  media: (id: string) => StageMedia;
  controls: ClientControls;
  sound: boolean;
}) {
  const { view, advancing, error } = controls;
  // 字号随画面短边缩放：短边 360 像素时 16px
  const fontSize = Math.max(9, (Math.min(width, height) * 16) / 360);
  const bg = scene.background ? media(scene.background).url : null;
  const image = scene.image ? media(scene.image).url : null;
  const video = scene.video ? media(scene.video.asset).url : null;
  const line = scene.text && 'line' in scene.text ? scene.text.line : null;
  const portrait = line?.portrait && !scene.video ? media(line.portrait).url : null;
  const choosing = view && 'options' in view && !advancing;
  const timing = choosing && view && 'options' in view ? view.timing : undefined;
  const timingKey = timing?.key ?? null;

  // 选项节点自带视频时，选项在 appearAt 秒或视频播完时出现；视频读不到时直接出现
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const gated = !!timing?.video && !!video && scene.video?.loop === false;
  const revealed = !gated || revealedKey === timingKey;
  const reveal = () => setRevealedKey(timingKey);
  // 先播一遍的视频播完后接着循环等待画面
  const [endedKey, setEndedKey] = useState<number | null>(null);
  const thenAsset = scene.video?.then && endedKey === scene.video.key ? scene.video.then : null;
  const thenUrl = thenAsset ? media(thenAsset).url : null;

  // 限时：选项出现后倒计时，可暂停；盖着菜单时不走；时间到了发"超时"
  const [paused, setPaused] = useState(false);
  const [left, setLeft] = useState<{ key: string; ms: number } | null>(null);
  const fired = useRef<string | null>(null);
  useEffect(() => {
    setLeft(timingKey && timing?.timer ? { key: timingKey, ms: timing.timer * 1000 } : null);
    fired.current = null;
  }, [timingKey]);
  const ticking = !!left && revealed && !paused && !overlay;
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
    if (!left || left.ms > 0 || left.key !== timingKey || fired.current === timingKey) return;
    fired.current = timingKey;
    controls.act({ t: 'timeout' }, '超时');
  }, [left, timingKey]);

  // 背景音乐
  const bgmUrl = scene.bgm ? media(scene.bgm).url : null;
  const bgm = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    bgm.current?.pause();
    bgm.current = null;
    if (!bgmUrl || !sound) return;
    const a = new Audio(bgmUrl);
    a.loop = true;
    a.volume = 0.6;
    void a.play().catch(() => undefined);
    bgm.current = a;
    return () => a.pause();
  }, [bgmUrl, sound]);

  // 配音：换到新的一句时播
  const voiceUrl = line?.voice ? media(line.voice).url : null;
  const textKey = scene.text?.key ?? -1;
  useEffect(() => {
    if (!voiceUrl || !sound) return;
    const a = new Audio(voiceUrl);
    void a.play().catch(() => undefined);
    return () => a.pause();
  }, [voiceUrl, textKey, sound]);

  // 音效：这一步里有就播一次
  const sfxUrl = scene.sfx ? media(scene.sfx.asset).url : null;
  const sfxKey = scene.sfx?.key ?? -1;
  useEffect(() => {
    if (!sfxUrl || !sound) return;
    const a = new Audio(sfxUrl);
    void a.play().catch(() => undefined);
    return () => a.pause();
  }, [sfxUrl, sfxKey, sound]);
  const voiceInfo = line?.voice ? media(line.voice) : null;

  const onStageClick = () => {
    if (overlay) return;
    if (advancing && !error) controls.act({ t: 'advance' }, '');
    // 视频没能自动播放等情况：点画面直接出现选项
    else if (choosing && !revealed) reveal();
  };

  return (
    <div
      className={cn(
        'client-stage relative shrink-0 overflow-hidden bg-black text-white',
        (advancing || (choosing && !revealed)) && 'cursor-pointer',
      )}
      style={{ width, height, fontSize }}
      onClick={onStageClick}
    >
      {bg && <img src={bg} alt="" className="absolute inset-0 size-full object-cover" />}
      {scene.background && !bg && !scene.video && !scene.image && (
        <Missing label="背景" asset={scene.background} info={media(scene.background)} full />
      )}
      {image && <img src={image} alt="" className="absolute inset-0 size-full object-contain" />}
      {scene.image && !image && !scene.video && <Missing label="图片" asset={scene.image} info={media(scene.image)} />}
      {scene.video &&
        (thenAsset ? (
          thenUrl ? (
            <video
              key={`${scene.video.key}-then`}
              src={thenUrl}
              autoPlay
              playsInline
              loop
              muted={!sound}
              className="absolute inset-0 size-full object-contain"
            />
          ) : (
            <Missing label="视频" asset={thenAsset} info={media(thenAsset)} full />
          )
        ) : video ? (
          <video
            key={scene.video.key}
            src={video}
            autoPlay
            playsInline
            loop={scene.video.loop}
            muted={!sound}
            className="absolute inset-0 size-full object-contain"
            onTimeUpdate={(e) => {
              const at = timing?.video?.appearAt;
              if (gated && !revealed && at !== undefined && e.currentTarget.currentTime >= at) reveal();
            }}
            onEnded={() => {
              if (gated && !revealed) reveal();
              if (scene.video?.then) setEndedKey(scene.video.key);
            }}
          />
        ) : (
          <Missing label="视频" asset={scene.video.asset} info={media(scene.video.asset)} full />
        ))}
      {((scene.bgm && !media(scene.bgm).url) || (scene.sfx && !sfxUrl)) && (
        <div className="client-sounds pointer-events-none absolute top-[0.5em] left-[0.5em] flex max-w-[70%] flex-col items-start gap-[0.25em]">
          {scene.bgm && !media(scene.bgm).url && <SoundTag label="音乐" asset={scene.bgm} info={media(scene.bgm)} />}
          {scene.sfx && !sfxUrl && <SoundTag label="音效" asset={scene.sfx.asset} info={media(scene.sfx.asset)} />}
        </div>
      )}
      {portrait && (
        <img
          src={portrait}
          alt=""
          className="absolute bottom-0 left-1/2 h-[72%] max-w-full -translate-x-1/2 object-contain object-bottom"
        />
      )}

      {scene.text && !choosing && (
        <div className="absolute inset-x-[4%] bottom-[4%] rounded-[0.6em] bg-black/65 px-[0.9em] pt-[0.5em] pb-[0.7em] leading-relaxed backdrop-blur-sm">
          {line && (
            <div className="mb-[0.2em] flex items-baseline gap-[0.5em] text-[0.85em] font-semibold text-amber-200">
              {line.speaker}
              {line.voice && voiceInfo && !voiceInfo.url && (
                <span className="truncate text-[0.7em] font-normal text-white/50" title={voiceInfo.note}>
                  🎙 {voiceInfo.placeholder ? '占位配音' : '配音'}：{soundText(line.voice, voiceInfo)}
                </span>
              )}
            </div>
          )}
          <div className={cn('text-[0.95em]', !line && 'text-white/85 italic')}>
            {line ? line.text : 'narration' in scene.text ? scene.text.narration : ''}
          </div>
          {advancing && <div className="client-next absolute right-[0.7em] bottom-[0.4em] text-[0.7em]">▼</div>}
        </div>
      )}

      {choosing && revealed && view && 'options' in view && (
        // 选项靠下排列，不压暗画面；只在底部加一层淡渐变保证字看得清
        <div className="client-choices pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-stretch gap-[0.45em] px-[6%] pt-[3em] pb-[5%]">
          {left && timing?.timer && (
            <div className="client-timer pointer-events-auto mb-[0.2em] flex items-center gap-[0.5em]">
              <div className="h-[0.35em] flex-1 overflow-hidden rounded-full bg-white/20">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-100 ease-linear',
                    left.ms < timing.timer * 300 ? 'bg-red-400' : 'bg-amber-300',
                  )}
                  style={{ width: `${(left.ms / (timing.timer * 1000)) * 100}%` }}
                />
              </div>
              <span className="w-[3em] text-right font-mono text-[0.7em] tabular-nums">
                {Math.ceil(left.ms / 1000)} 秒
              </span>
              <button
                type="button"
                className="rounded-full p-[0.2em] text-white/80 hover:bg-white/15"
                title={paused ? '继续计时' : '暂停计时（测试用）'}
                onClick={(e) => {
                  e.stopPropagation();
                  setPaused(!paused);
                }}
              >
                {paused ? <Play className="size-[0.85em]" /> : <Pause className="size-[0.85em]" />}
              </button>
            </div>
          )}
          {view.prompt && <div className="mb-[0.2em] text-center text-[0.8em] text-white/90">{view.prompt}</div>}
          {view.options.map((o, i) => (
            <button
              key={i}
              type="button"
              title={o.hint}
              className="pointer-events-auto rounded-[0.5em] border border-white/30 bg-black/20 px-[0.8em] py-[0.4em] text-[0.82em] leading-snug transition-colors hover:border-white/60 hover:bg-black/40"
              onClick={(e) => {
                e.stopPropagation();
                controls.act(o.action, o.label);
              }}
            >
              {o.label}
              {o.hint && <span className="ms-[0.4em] text-[0.75em] text-white/70">{o.hint}</span>}
            </button>
          ))}
          {!view.options.length && <div className="text-[0.8em] text-white/70">（没有可选的操作）</div>}
        </div>
      )}

      {view && 'finished' in view && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-[0.8em] bg-black/60">
          <div className="text-[1.2em] font-semibold">{controls.back ? '失败了' : '周目结束'}</div>
          {controls.back && (
            <button
              type="button"
              className="inline-flex items-center gap-[0.3em] rounded-[0.5em] border border-amber-300/70 bg-amber-300/15 px-[0.8em] py-[0.4em] text-[0.85em] text-amber-100 hover:bg-amber-300/30"
              onClick={(e) => {
                e.stopPropagation();
                controls.back?.run();
              }}
            >
              <Undo2 className="size-[1em]" />
              {controls.back.label}
            </button>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-[0.3em] rounded-[0.5em] border border-white/40 px-[0.8em] py-[0.4em] text-[0.85em] hover:bg-white/20"
            onClick={(e) => {
              e.stopPropagation();
              controls.restart();
            }}
          >
            <RotateCcw className="size-[1em]" />
            再玩一次
          </button>
        </div>
      )}
      {view && 'unknown' in view && (
        <div className="absolute inset-x-0 top-1/3 text-center text-[0.8em] text-red-300">
          试玩还不支持等待类型 {view.unknown}
        </div>
      )}
      {error && (
        <div className="absolute inset-x-[6%] top-[30%] rounded-[0.5em] bg-red-900/80 p-[0.7em] text-[0.8em]">
          运行出错：{error}
        </div>
      )}
      {overlay}
    </div>
  );
}
