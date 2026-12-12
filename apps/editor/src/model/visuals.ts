/**
 * 节点和剧情图用到的画面（背景、图片、视频、说话人的立绘），按出现先后列出，给画布缩略图和预览用。
 * 只读原始数据，写到一半的节点也不出错。
 */
import { asList, asRecord, asText } from '@studio/kernel';
import { portraitChoices } from './script.ts';
import type { Raw } from './project.ts';

export type VisualKind = 'bg' | 'image' | 'video' | 'portrait';

export interface Visual {
  kind: VisualKind;
  asset: string;
}

export const VISUAL_LABELS: Record<VisualKind, string> = { bg: '背景', image: '图片', video: '视频', portrait: '立绘' };

/** 一个节点里的画面；同一个素材只列一次。characters：角色 id → 角色原始数据 */
export function nodeVisuals(node: Raw, characters: ReadonlyMap<string, unknown>): Visual[] {
  const out: Visual[] = [];
  const add = (kind: VisualKind, asset: string) => {
    if (asset && !out.some((v) => v.asset === asset)) out.push({ kind, asset });
  };
  for (const step of asList(node.steps)) {
    const s = asRecord(step);
    if (typeof s.bg === 'string') add('bg', s.bg);
    if (typeof s.image === 'string') add('image', s.image);
    if (s.video !== undefined) add('video', typeof s.video === 'string' ? s.video : asText(asRecord(s.video).id));
    if (s.line !== undefined) {
      const line = asRecord(s.line);
      const character = characters.get(asText(line.who));
      const asset = character ? portraitChoices(character, line)?.asset : undefined;
      if (asset) add('portrait', asset);
    }
  }
  if (typeof node.idleVideo === 'string') add('video', node.idleVideo);
  return out;
}

/** 整张剧情图的画面：从开始节点起，按节点先后合起来 */
export function flowVisuals(flow: Raw, characters: ReadonlyMap<string, unknown>): Visual[] {
  const nodes = asRecord(flow.nodes);
  const order = [...new Set([asText(flow.start), ...Object.keys(nodes)].filter((id) => id && nodes[id]))];
  const out: Visual[] = [];
  for (const id of order) {
    for (const v of nodeVisuals(asRecord(nodes[id]), characters))
      if (!out.some((o) => o.asset === v.asset)) out.push(v);
  }
  return out;
}
