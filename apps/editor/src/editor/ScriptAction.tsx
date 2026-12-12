/** 剧情动作共用的图标和标签，按钮与卡片使用同一套名称。 */
import {
  CircleStop,
  Image,
  ImagePlus,
  MessageSquare,
  Music2,
  Pause,
  SlidersHorizontal,
  Video,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@studio/ui/components/badge';
import { cn } from '@studio/ui/lib/utils';

export const ACTION_LABELS: Record<string, string> = {
  bg: '背景',
  image: '图片',
  video: '视频',
  bgm: '音乐',
  bgm_stop: '停止音乐',
  sfx: '音效',
  wait: '停顿',
  effect: '效果',
};

const ICONS: Record<string, LucideIcon> = {
  text: MessageSquare,
  bg: Image,
  image: ImagePlus,
  video: Video,
  bgm: Music2,
  bgm_stop: CircleStop,
  sfx: Volume2,
  wait: Pause,
  effect: SlidersHorizontal,
};

export function ActionIcon({ kind }: { kind: string }) {
  const Icon = ICONS[kind] ?? SlidersHorizontal;
  return <Icon aria-hidden="true" />;
}

export function ActionLabel({ kind, compact = false }: { kind: string; compact?: boolean }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'rounded-md border-primary/30 bg-primary/15 px-1.5 text-[11px] text-foreground',
        compact && 'h-4 gap-1 px-1 py-0 text-[10px] [&>svg]:size-2.5!',
      )}
    >
      <ActionIcon kind={kind} />
      {ACTION_LABELS[kind] ?? kind}
    </Badge>
  );
}
