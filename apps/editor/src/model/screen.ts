/** 工程的画面尺寸：决定客户端宽高比，试玩窗口和预览都照它 */
import { asRecord } from '@studio/kernel';
import type { DocValues } from '@studio/project/files';
import { manifestOf } from './project.ts';

export interface Screen {
  width: number;
  height: number;
}

/** 工程没设画面尺寸时按这个算 */
export const DEFAULT_SCREEN: Screen = { width: 1280, height: 720 };

export const SCREEN_PRESETS: (Screen & { label: string })[] = [
  { label: '竖屏 9:16', width: 1080, height: 1920 },
  { label: '横屏 16:9', width: 1920, height: 1080 },
  { label: '横屏 4:3', width: 1440, height: 1080 },
];

export function screenOf(values: DocValues): Screen {
  const s = asRecord(manifestOf(values).screen);
  return typeof s.width === 'number' && typeof s.height === 'number' && s.width > 0 && s.height > 0
    ? { width: s.width, height: s.height }
    : DEFAULT_SCREEN;
}
