/**
 * 零 DOM 的 Canvas 2D 小游戏舞台渲染器与点击热区布局。
 */
import type { ResolvedMedia, RuntimeSession, SessionSnapshot } from '@studio/runtime';
import type { MiniGameHost, MiniGameImage } from './platform.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Hitbox extends Rect {
  onTap(): void;
}

export interface RenderContextState {
  stage: Rect;
  screenW: number;
  screenH: number;
  started: boolean;
  snap: SessionSnapshot;
  session: RuntimeSession;
  panel: 'none' | 'chapters' | 'settings' | 'history';
  treeChapterId: string | null;
  revealed: boolean;
  timerLeftMs: number | null;
  timerTotalMs: number | null;
  mediaOf(id: string): ResolvedMedia;
  onStart(): void;
  onAdvance(): void;
  onReveal(): void;
  onActChoice(index: number): void;
  onActAction(action: { t: string; [k: string]: unknown }): void;
  onRestart(): void;
  onRewind(): void;
  onDismissNotice(): void;
  onOpenPanel(p: 'none' | 'chapters' | 'settings' | 'history'): void;
  onSelectTreeChapter(id: string | null): void;
  onStartChapter(id: string): void;
  onJumpChoice(chId: string, key: string): void;
  onToggleSound(): void;
  onCycleTimerMode(): void;
}

export class ImageCache {
  private readonly host: MiniGameHost;
  private readonly cache = new Map<string, { img: MiniGameImage; loaded: boolean }>();
  private readonly onLoad: () => void;

  constructor(host: MiniGameHost, onLoad: () => void) {
    this.host = host;
    this.onLoad = onLoad;
  }

  get(url: string): MiniGameImage | null {
    const existing = this.cache.get(url);
    if (existing) return existing.loaded ? existing.img : null;
    const img = this.host.createImage();
    const rec = { img, loaded: false };
    this.cache.set(url, rec);
    img.onload = () => {
      rec.loaded = true;
      this.onLoad();
    };
    img.onerror = () => {
      rec.loaded = false;
    };
    img.src = url;
    return null;
  }
}

export function computeStageRect(screenW: number, screenH: number, design: { width: number; height: number }): Rect {
  const ratio = design.width / Math.max(1, design.height);
  if (screenW / Math.max(1, screenH) > ratio) {
    const h = screenH;
    const w = Math.round(h * ratio);
    return { x: Math.round((screenW - w) / 2), y: 0, w, h };
  }
  const w = screenW;
  const h = Math.round(w / ratio);
  return { x: 0, y: Math.round((screenH - h) / 2), w, h };
}

function roundRect(ctx: CanvasRenderingContext2D, r: Rect, radius: number): void {
  const rad = Math.min(radius, r.w / 2, r.h / 2);
  ctx.beginPath();
  ctx.moveTo(r.x + rad, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of para) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxW && line.length > 0) {
        out.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line || para === '') out.push(line);
  }
  return out;
}

function drawImageFit(
  ctx: CanvasRenderingContext2D,
  img: MiniGameImage,
  box: Rect,
  mode: 'cover' | 'contain',
): void {
  if (!img.width || !img.height) return;
  const scale = mode === 'cover' ? Math.max(box.w / img.width, box.h / img.height) : Math.min(box.w / img.width, box.h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  const dx = box.x + (box.w - dw) / 2;
  const dy = box.y + (box.h - dh) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.drawImage(img as unknown as CanvasImageSource, dx, dy, dw, dh);
  ctx.restore();
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  images: ImageCache,
  rc: RenderContextState,
): Hitbox[] {
  const hitboxes: Hitbox[] = [];
  const { stage, screenW, screenH, snap } = rc;
  const fs = Math.max(12, Math.round((Math.min(stage.w, stage.h) * 16) / 360));
  const font = (size: number, bold = false) => `${bold ? 'bold ' : ''}${Math.round(size)}px sans-serif`;

  // 1. 黑底 + 舞台底色
  ctx.fillStyle = '#09090c';
  ctx.fillRect(0, 0, screenW, screenH);
  ctx.fillStyle = '#111116';
  ctx.fillRect(stage.x, stage.y, stage.w, stage.h);

  // 1.5 未开始：显示正式封面标题页（点击「开始/继续」解锁小游戏音频）
  if (!rc.started && rc.panel === 'none') {
    const coverId = rc.session.exportBundle.meta.coverAsset;
    if (coverId) {
      const info = rc.mediaOf(coverId);
      const img = info.url ? images.get(info.url) : null;
      if (img) drawImageFit(ctx, img, stage, 'cover');
    }
    ctx.fillStyle = 'rgba(8, 8, 14, 0.62)';
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);

    const cx = stage.x + stage.w / 2;
    const titleY = stage.y + Math.round(stage.h * 0.54);
    ctx.font = font(fs * 1.65, true);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(rc.session.exportBundle.meta.name, cx, titleY);

    ctx.font = font(fs * 0.78);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(
      `v${rc.session.exportBundle.meta.version} · 已探索结局 ${snap.exploration.exploredEnds}/${snap.exploration.totalEnds}`,
      cx,
      titleY + Math.round(fs * 2.0),
    );
    ctx.textAlign = 'left';

    const bw = Math.round(stage.w * 0.56);
    const bh = Math.round(fs * 2.6);
    let by = titleY + Math.round(fs * 3.8);
    const startBtn: Rect = { x: stage.x + Math.round((stage.w - bw) / 2), y: by, w: bw, h: bh };
    drawButton(ctx, startBtn, snap.state.actionCount > 0 ? '继续游戏' : '开始游戏', fs * 0.95, true);
    hitboxes.push({ ...startBtn, onTap: rc.onStart });
    by += bh + Math.round(fs * 0.75);

    const setBtn: Rect = { x: stage.x + Math.round((stage.w - bw) / 2), y: by, w: bw, h: bh };
    drawButton(ctx, setBtn, '游戏设置', fs * 0.9, false);
    hitboxes.push({ ...setBtn, onTap: () => rc.onOpenPanel('settings') });
    return hitboxes;
  }

  const scene = snap.scene;
  const view = snap.pending;
  const choosing = !!(view && 'options' in view && !snap.advancing);

  // 2. 背景与插图
  if (scene.background) {
    const info = rc.mediaOf(scene.background);
    const img = info.url ? images.get(info.url) : null;
    if (img) {
      drawImageFit(ctx, img, stage, 'cover');
    } else if (!scene.video && !scene.image) {
      drawMissingCard(ctx, stage, fs, '背景', scene.background, info);
    }
  }
  if (scene.image) {
    const info = rc.mediaOf(scene.image);
    const img = info.url ? images.get(info.url) : null;
    if (img) drawImageFit(ctx, img, stage, 'contain');
    else if (!scene.video) drawMissingCard(ctx, stage, fs, '图片', scene.image, info);
  }
  if (scene.video) {
    const info = rc.mediaOf(scene.video.asset);
    if (!info.url) drawMissingCard(ctx, stage, fs, '视频', scene.video.asset, info);
  }

  // 3. 角色立绘
  const line = scene.text && 'line' in scene.text ? scene.text.line : null;
  if (line?.portrait && !scene.video) {
    const info = rc.mediaOf(line.portrait);
    const img = info.url ? images.get(info.url) : null;
    if (img) {
      const ph = Math.round(stage.h * 0.72);
      const pw = Math.round((img.width / Math.max(1, img.height)) * ph);
      const drawBox: Rect = {
        x: stage.x + Math.round((stage.w - Math.min(stage.w, pw)) / 2),
        y: stage.y + stage.h - ph,
        w: Math.min(stage.w, pw),
        h: ph,
      };
      drawImageFit(ctx, img, drawBox, 'contain');
    }
  }

  // 4. 点击舞台推进或显示选项（放在底层热区）
  if (rc.panel === 'none') {
    if (snap.advancing && !snap.error) {
      hitboxes.push({ ...stage, onTap: rc.onAdvance });
    } else if (choosing && !rc.revealed) {
      hitboxes.push({ ...stage, onTap: rc.onReveal });
    }
  }

  // 5. 对白 / 旁白框
  if (scene.text && !choosing && rc.panel === 'none') {
    const padX = Math.round(stage.w * 0.045);
    const boxW = stage.w - padX * 2;
    const textContent = line ? line.text : 'narration' in scene.text ? scene.text.narration : '';
    ctx.font = font(fs * 0.95);
    const lines = wrapText(ctx, textContent, boxW - fs * 1.8);
    const lineH = Math.round(fs * 1.45);
    const headerH = line ? Math.round(fs * 1.35) : 0;
    const boxH = Math.max(Math.round(fs * 4.2), headerH + lines.length * lineH + Math.round(fs * 1.4));
    const box: Rect = {
      x: stage.x + padX,
      y: stage.y + stage.h - boxH - Math.round(stage.h * 0.035),
      w: boxW,
      h: boxH,
    };

    roundRect(ctx, box, fs * 0.6);
    ctx.fillStyle = 'rgba(8, 8, 12, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    let ty = box.y + Math.round(fs * 0.7);
    if (line) {
      ctx.font = font(fs * 0.88, true);
      ctx.fillStyle = '#fde68a';
      ctx.textBaseline = 'top';
      ctx.fillText(line.speaker, box.x + Math.round(fs * 0.9), ty);
      ty += headerH;
    }
    ctx.font = font(fs * 0.95);
    ctx.fillStyle = line ? '#ffffff' : 'rgba(255, 255, 255, 0.86)';
    ctx.textBaseline = 'top';
    for (const l of lines) {
      ctx.fillText(l, box.x + Math.round(fs * 0.9), ty);
      ty += lineH;
    }
    if (snap.advancing) {
      ctx.font = font(fs * 0.72);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.fillText('▼', box.x + box.w - fs * 1.3, box.y + box.h - fs * 1.1);
    }
  }

  // 6. 选项列表与限时进度条
  if (choosing && rc.revealed && view && 'options' in view && rc.panel === 'none') {
    const padX = Math.round(stage.w * 0.06);
    const btnW = stage.w - padX * 2;
    const btnH = Math.round(fs * 2.5);
    const gap = Math.round(fs * 0.55);
    const totalH = view.options.length * (btnH + gap) + (view.prompt ? fs * 1.8 : 0) + (rc.timerLeftMs !== null ? fs * 1.6 : 0);
    let y = stage.y + stage.h - totalH - Math.round(stage.h * 0.05);

    if (rc.timerLeftMs !== null && rc.timerTotalMs && rc.timerTotalMs > 0) {
      const pct = Math.max(0, Math.min(1, rc.timerLeftMs / rc.timerTotalMs));
      const track: Rect = { x: stage.x + padX, y, w: btnW - fs * 3.5, h: Math.round(fs * 0.45) };
      roundRect(ctx, track, track.h / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();
      roundRect(ctx, { ...track, w: Math.max(track.h, Math.round(track.w * pct)) }, track.h / 2);
      ctx.fillStyle = pct < 0.3 ? '#f87171' : '#fcd34d';
      ctx.fill();
      ctx.font = font(fs * 0.76, true);
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.ceil(rc.timerLeftMs / 1000)} 秒`, track.x + track.w + fs * 0.5, track.y + track.h / 2);
      y += Math.round(fs * 1.5);
    }

    if (view.prompt) {
      ctx.font = font(fs * 0.85, true);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(view.prompt, stage.x + stage.w / 2, y);
      ctx.textAlign = 'left';
      y += Math.round(fs * 1.6);
    }

    for (const opt of view.options) {
      const r: Rect = { x: stage.x + padX, y, w: btnW, h: btnH };
      roundRect(ctx, r, fs * 0.5);
      ctx.fillStyle = 'rgba(14, 14, 22, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = font(fs * 0.88);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opt.label, r.x + r.w / 2, r.y + r.h / 2);
      ctx.textAlign = 'left';

      const action = opt.action;
      hitboxes.push({
        ...r,
        onTap: () => {
          if (action.t === 'choose' && typeof action.index === 'number') rc.onActChoice(action.index);
          else rc.onActAction(action as unknown as { t: string; [k: string]: unknown });
        },
      });
      y += btnH + gap;
    }
  }

  // 7. 结局 / 失败遮罩
  if (view && 'finished' in view && rc.panel === 'none') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
    const cy = stage.y + Math.round(stage.h * 0.42);
    ctx.font = font(fs * 1.35, true);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(snap.rewindBack ? '失败了' : '周目结束', stage.x + stage.w / 2, cy);
    ctx.textAlign = 'left';

    let by = cy + Math.round(fs * 2.2);
    const bw = Math.round(stage.w * 0.52);
    const bh = Math.round(fs * 2.4);
    if (snap.rewindBack) {
      const r: Rect = { x: stage.x + Math.round((stage.w - bw) / 2), y: by, w: bw, h: bh };
      drawButton(ctx, r, snap.rewindBack.label, fs, true);
      hitboxes.push({ ...r, onTap: rc.onRewind });
      by += bh + Math.round(fs * 0.8);
    }
    const rRestart: Rect = { x: stage.x + Math.round((stage.w - bw) / 2), y: by, w: bw, h: bh };
    drawButton(ctx, rRestart, '再玩一次', fs, false);
    hitboxes.push({ ...rRestart, onTap: rc.onRestart });
  }

  // 8. 顶部 HUD 按钮（回看 / 章节 / 设置）
  const hudH = Math.round(fs * 1.8);
  const hudW = Math.round(fs * 3.4);
  const hudY = stage.y + Math.round(fs * 0.7);
  let hudRight = stage.x + stage.w - Math.round(fs * 0.7);

  const settingsBtn: Rect = { x: hudRight - hudW, y: hudY, w: hudW, h: hudH };
  drawButton(ctx, settingsBtn, '设置', fs * 0.85, false);
  hitboxes.push({ ...settingsBtn, onTap: () => rc.onOpenPanel(rc.panel === 'settings' ? 'none' : 'settings') });
  hudRight -= hudW + Math.round(fs * 0.45);

  if (snap.usesChapterMenu) {
    const chBtn: Rect = { x: hudRight - hudW, y: hudY, w: hudW, h: hudH };
    drawButton(ctx, chBtn, '章节', fs * 0.85, false);
    hitboxes.push({
      ...chBtn,
      onTap: () => {
        rc.onSelectTreeChapter(null);
        rc.onOpenPanel(rc.panel === 'chapters' ? 'none' : 'chapters');
      },
    });
    hudRight -= hudW + Math.round(fs * 0.45);
  }

  const histBtn: Rect = { x: hudRight - hudW, y: hudY, w: hudW, h: hudH };
  drawButton(ctx, histBtn, '回看', fs * 0.85, false);
  hitboxes.push({ ...histBtn, onTap: () => rc.onOpenPanel(rc.panel === 'history' ? 'none' : 'history') });

  // 9. 更新提示条
  if (snap.notice && rc.panel === 'none') {
    const nr: Rect = {
      x: stage.x + Math.round(stage.w * 0.05),
      y: hudY + hudH + Math.round(fs * 0.6),
      w: Math.round(stage.w * 0.9),
      h: Math.round(fs * 2.6),
    };
    roundRect(ctx, nr, fs * 0.45);
    ctx.fillStyle = 'rgba(28, 20, 8, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.stroke();
    ctx.font = font(fs * 0.76);
    ctx.fillStyle = '#fde68a';
    ctx.textBaseline = 'middle';
    ctx.fillText(snap.notice.message, nr.x + fs * 0.7, nr.y + nr.h / 2);
    hitboxes.push({ ...nr, onTap: rc.onDismissNotice });
  }

  // 10. 设置面板 / 章节菜单遮罩
  if (rc.panel !== 'none') {
    ctx.fillStyle = 'rgba(10, 10, 16, 0.94)';
    ctx.fillRect(stage.x, stage.y, stage.w, stage.h);
    const pad = Math.round(fs * 1.1);
    ctx.font = font(fs * 1.05, true);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    const panelTitle =
      rc.panel === 'settings'
        ? '游戏设置'
        : rc.panel === 'history'
          ? `剧情回看（最近 ${Math.min(12, snap.history.length)} 条）`
          : rc.treeChapterId
            ? '章节剧情树'
            : '章节选择';
    ctx.fillText(panelTitle, stage.x + pad, stage.y + pad + hudH / 2);

    const closeBtn: Rect = { x: stage.x + stage.w - pad - hudW, y: stage.y + pad, w: hudW, h: hudH };
    drawButton(ctx, closeBtn, '关闭', fs * 0.85, false);
    hitboxes.push({ ...closeBtn, onTap: () => rc.onOpenPanel('none') });

    let y = stage.y + pad + hudH + Math.round(fs * 1.1);
    const cardW = stage.w - pad * 2;
    const cardH = Math.round(fs * 3.0);

    if (rc.panel === 'settings') {
      const soundBtn: Rect = { x: stage.x + pad, y, w: cardW, h: cardH };
      drawButton(ctx, soundBtn, `声音开关：${snap.profile.settings.sound ? '已开启' : '已静音'}（点此切换）`, fs * 0.9, false);
      hitboxes.push({ ...soundBtn, onTap: rc.onToggleSound });
      y += cardH + Math.round(fs * 0.7);

      const modeName =
        snap.profile.settings.timerMode === 'relaxed'
          ? '放宽（2倍时间）'
          : snap.profile.settings.timerMode === 'off'
            ? '关闭限时'
            : '正常';
      const timerBtn: Rect = { x: stage.x + pad, y, w: cardW, h: cardH };
      drawButton(ctx, timerBtn, `限时选择辅助：${modeName}（点此切换）`, fs * 0.9, false);
      hitboxes.push({ ...timerBtn, onTap: rc.onCycleTimerMode });
      y += cardH + Math.round(fs * 1.0);

      ctx.font = font(fs * 0.8);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `探索度：选项 ${snap.exploration.exploredOptions}/${snap.exploration.totalOptions} · 结局 ${snap.exploration.exploredEnds}/${snap.exploration.totalEnds}`,
        stage.x + pad,
        y,
      );
    } else if (rc.panel === 'history') {
      const recent = [...snap.history].reverse().slice(0, 12);
      if (recent.length === 0) {
        ctx.font = font(fs * 0.85);
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.textBaseline = 'top';
        ctx.fillText('暂无对话记录', stage.x + pad, y);
      } else {
        for (const h of recent) {
          if (y > stage.y + stage.h - fs * 2.5) break;
          ctx.font = font(fs * 0.82, h.kind === 'choice');
          ctx.fillStyle = h.kind === 'choice' ? '#fde68a' : h.kind === 'narration' ? 'rgba(255,255,255,0.72)' : '#ffffff';
          ctx.textBaseline = 'top';
          const prefix = h.kind === 'choice' ? '［已选］' : h.kind === 'line' && h.speaker ? `${h.speaker}：` : '';
          const wrapped = wrapText(ctx, `${prefix}${h.text}`, cardW);
          for (const lineStr of wrapped.slice(0, 2)) {
            ctx.fillText(lineStr, stage.x + pad, y);
            y += Math.round(fs * 1.25);
          }
          y += Math.round(fs * 0.45);
        }
      }
    } else if (!rc.treeChapterId) {
      for (const ch of snap.chapters) {
        const r: Rect = { x: stage.x + pad, y, w: cardW, h: cardH };
        const status = ch.cleared ? '已通关' : ch.unlocked ? '已解锁' : '未解锁';
        drawButton(ctx, r, `${ch.label}（${status}）`, fs * 0.88, ch.unlocked);
        if (ch.unlocked) {
          hitboxes.push({
            ...r,
            onTap: () => {
              if (snap.rewindEnabled) rc.onSelectTreeChapter(ch.id);
              else rc.onStartChapter(ch.id);
            },
          });
        }
        y += cardH + Math.round(fs * 0.65);
      }
    } else {
      const chId = rc.treeChapterId;
      const backBtn: Rect = { x: stage.x + pad, y, w: Math.round(cardW * 0.45), h: Math.round(fs * 2.2) };
      drawButton(ctx, backBtn, '← 返回章节列表', fs * 0.82, false);
      hitboxes.push({ ...backBtn, onTap: () => rc.onSelectTreeChapter(null) });

      const startBtn: Rect = { x: stage.x + pad + Math.round(cardW * 0.5), y, w: Math.round(cardW * 0.5), h: Math.round(fs * 2.2) };
      drawButton(ctx, startBtn, '从本章开头重玩', fs * 0.82, true);
      hitboxes.push({ ...startBtn, onTap: () => rc.onStartChapter(chId) });
      y += Math.round(fs * 2.9);

      const jumpable = rc.session.canJumpInChapter(chId);
      for (const sec of rc.session.chapterTree(chId)) {
        for (const c of sec.choices) {
          if (!c.reached) continue;
          const r: Rect = { x: stage.x + pad, y, w: cardW, h: Math.round(fs * 2.4) };
          drawButton(ctx, r, `${sec.label} · ${c.prompt}${jumpable ? '（点此重选）' : ''}`, fs * 0.82, jumpable);
          if (jumpable) hitboxes.push({ ...r, onTap: () => rc.onJumpChoice(chId, c.key) });
          y += Math.round(fs * 2.9);
        }
      }
    }
  }

  return hitboxes;
}

function drawButton(ctx: CanvasRenderingContext2D, r: Rect, label: string, fs: number, accent: boolean): void {
  roundRect(ctx, r, fs * 0.45);
  ctx.fillStyle = accent ? 'rgba(251, 191, 36, 0.2)' : 'rgba(255, 255, 255, 0.1)';
  ctx.fill();
  ctx.strokeStyle = accent ? 'rgba(251, 191, 36, 0.72)' : 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = `${Math.round(fs)}px sans-serif`;
  ctx.fillStyle = accent ? '#fef3c7' : '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2);
  ctx.textAlign = 'left';
}

function drawMissingCard(
  ctx: CanvasRenderingContext2D,
  stage: Rect,
  fs: number,
  label: string,
  asset: string,
  info: ResolvedMedia,
): void {
  const box: Rect = {
    x: stage.x + Math.round(stage.w * 0.1),
    y: stage.y + Math.round(stage.h * 0.2),
    w: Math.round(stage.w * 0.8),
    h: Math.round(fs * 4.5),
  };
  roundRect(ctx, box, fs * 0.5);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.stroke();
  ctx.font = `bold ${Math.round(fs * 0.88)}px sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const title = info.placeholder ? `占位${label} · ${info.name || asset}` : `[${label}] ${info.name || asset}`;
  ctx.fillText(title, box.x + box.w / 2, box.y + box.h * 0.38);
  if (info.note) {
    ctx.font = `${Math.round(fs * 0.72)}px sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText(info.note, box.x + box.w / 2, box.y + box.h * 0.72);
  }
  ctx.textAlign = 'left';
}
