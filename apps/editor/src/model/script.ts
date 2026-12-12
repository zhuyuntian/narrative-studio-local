/** 剧本式输入：一行是一步；"角色名：台词"是对白，不带角色名是旁白 */
import { asRecord, asText } from '@studio/kernel';
import type { Raw } from './project.ts';

const SPEAKER = /^\s*([^：:\s]{1,16})\s*[：:]\s*([\s\S]*)$/;
export const NARRATOR_WORDS = ['旁白', '叙述'];

/**
 * 输入的文字以"名字："开头、且名字是已有角色（名字或 id）或"旁白"时，拆出说话人。
 * 返回 who 为 '' 表示旁白；不是这种写法时返回 null。
 */
export function splitSpeaker(
  text: string,
  characters: readonly { id: string; name: string }[],
): { who: string; text: string } | null {
  const m = SPEAKER.exec(text);
  if (!m) return null;
  const name = m[1] ?? '';
  const rest = m[2] ?? '';
  if (NARRATOR_WORDS.includes(name)) return { who: '', text: rest };
  const c = characters.find((x) => x.name === name || x.id === name);
  return c ? { who: c.id, text: rest } : null;
}

/** 说话人输入框里的文字 → who：角色名换成 id，其余原样（可以是临时角色，如"路人"） */
export function speakerId(input: string, characters: readonly { id: string; name: string }[]): string {
  const name = input.trim();
  return characters.find((c) => c.name === name || c.id === name)?.id ?? name;
}

export const isTextStep = (step: unknown): boolean => {
  const s = asRecord(step);
  return s.line !== undefined || s.narration !== undefined;
};

/** 台词 / 旁白这一步的说话人（旁白为 ''）和文字 */
export function textOf(step: unknown): { who: string; text: string } {
  const s = asRecord(step);
  if (s.line !== undefined) {
    const line = asRecord(s.line);
    return { who: asText(line.who), text: asText(line.text) };
  }
  return { who: '', text: asText(s.narration) };
}

/** 改说话人或文字，保留对白上的配音、表情、服装 */
export function withText(step: unknown, who: string, text: string): Raw {
  const old = asRecord(asRecord(step).line);
  if (!who) return { narration: text };
  const rest = Object.fromEntries(Object.entries(old).filter(([k]) => k !== 'who' && k !== 'text'));
  return { line: { who, text, ...rest } };
}

export interface InsertKind {
  key: string;
  label: string;
  create(): Raw;
}

export const INSERT_KINDS: InsertKind[] = [
  { key: 'text', label: '台词 / 旁白', create: () => ({ narration: '' }) },
  { key: 'bg', label: '背景', create: () => ({ bg: '' }) },
  { key: 'image', label: '图片', create: () => ({ image: '' }) },
  { key: 'video', label: '视频', create: () => ({ video: '' }) },
  { key: 'bgm', label: '音乐', create: () => ({ bgm: '' }) },
  { key: 'bgm_stop', label: '停止音乐', create: () => ({ bgm: 'stop' }) },
  { key: 'sfx', label: '音效', create: () => ({ sfx: '' }) },
  { key: 'wait', label: '停顿', create: () => ({ wait: 1 }) },
  { key: 'effect', label: '效果', create: () => ({ effect: { flag: { name: 'mark', value: true } } }) },
];

/** 每种素材步骤可以选的素材类型 */
export const STEP_ASSET_TYPES: Record<string, readonly string[]> = {
  bg: ['bg'],
  image: ['image', 'portrait'],
  video: ['video'],
  bgm: ['bgm'],
  sfx: ['sfx'],
};

export interface PortraitChoices {
  outfits: string[];
  /** 当前服装下有的表情 */
  faces: string[];
  /** 不填服装时用的服装（立绘表里的第一套） */
  defaultOutfit: string;
  /** 实际显示的立绘素材（与内核 run.ts 的取法一致） */
  asset: string;
}

/** 角色有立绘表时，这句对白可选的服装、表情，以及最后显示哪张立绘；没有立绘表返回 null */
export function portraitChoices(character: unknown, line: unknown): PortraitChoices | null {
  const portraits = asRecord(asRecord(character).portraits);
  const map = asRecord(portraits.map);
  const outfits = Object.keys(map);
  if (!outfits.length) return null;
  const l = asRecord(line);
  const defaultOutfit = outfits[0] ?? '';
  const outfit = asText(l.outfit) || defaultOutfit;
  const face = asText(l.face) || 'neutral';
  const faces = map[outfit] !== undefined ? Object.keys(asRecord(map[outfit])) : [];
  const asset = asText(asRecord(map[outfit])[face]) || asText(portraits.default);
  return { outfits, faces, defaultOutfit, asset };
}

/**
 * 立绘两项都是必填：什么都没填时整个去掉（不留空的 portraits: {}），
 * 只填了默认立绘时补一个空的"按服装和表情"。
 */
export function tidyPortraits(v: unknown): unknown {
  const r = asRecord(v);
  const hasDefault = asText(r.default) !== '';
  const hasMap = Object.keys(asRecord(r.map)).length > 0;
  if (!hasDefault && !hasMap) return undefined;
  return r.map === undefined ? { ...r, map: {} } : r;
}
