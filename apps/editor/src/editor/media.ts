/** 素材预览：素材 id → 文件地址（文件存在时）。试玩、画布缩略图、地图预览共用 */
import { useCallback, useEffect, useState } from 'react';
import type { DocValues } from '@studio/project/files';
import { api, mediaFileUrl } from '../api.ts';
import { assetInfo, missingNote } from '../model/assets.ts';

/**
 * url：文件存在时的地址；note：没有文件时的说明（占位素材是"占位：描述"）；
 * placeholder：素材库里登记为占位
 */
export interface MediaInfo {
  name: string;
  url: string | null;
  type: string;
  note: string;
  placeholder: boolean;
}

export type MediaLookup = (id: string) => MediaInfo;

/** 素材 id → 预览地址（文件存在时） */
export function useMediaLookup(dir: string, values: DocValues): MediaLookup {
  const [files, setFiles] = useState<Set<string> | null>(null);
  useEffect(() => {
    api
      .media(dir)
      .then((list) => setFiles(new Set(list.map((m) => m.path))))
      .catch(() => setFiles(new Set()));
  }, [dir]);
  return useCallback(
    (id: string): MediaInfo => {
      const info = assetInfo(values, id);
      const url = info.file && files?.has(info.file) ? mediaFileUrl(dir, info.file) : null;
      return {
        name: info.name,
        url,
        type: info.type,
        note: url ? '' : missingNote(info),
        placeholder: info.registered && info.status === 'placeholder',
      };
    },
    [dir, values, files],
  );
}
