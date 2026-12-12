/**
 * 地址：#/ 工程列表；#/p/<文件夹> 总览；#/p/<文件夹>/f/<剧情图>[?node=<节点>] 画布；#/p/<文件夹>/ch/<章> 章画布；
 * #/p/<文件夹>/c[/<角色>] 角色；#/p/<文件夹>/s 设置；#/p/<文件夹>/a 素材；
 * #/p/<文件夹>/k 检查；#/p/<文件夹>/t[/<剧情图>] 试玩（从开局或指定剧情图开始）；#/p/<文件夹>/e 导出发布
 */
export type Page = 'overview' | 'flow' | 'chapter' | 'characters' | 'settings' | 'assets' | 'check' | 'play' | 'export';

export interface Route {
  dir?: string;
  page?: Page;
  flowId?: string;
  chapterId?: string;
  nodeId?: string;
  characterId?: string;
  /** 试玩的起点 */
  playFlow?: string;
}

const ROUTE = /^#\/p\/([a-z0-9_]+)(?:\/(f|ch|c|s|a|k|t|e)(?:\/([a-z0-9_]+))?)?(?:\?node=([^&]+))?$/;
const PAGES: Record<string, Page> = {
  f: 'flow',
  ch: 'chapter',
  c: 'characters',
  s: 'settings',
  a: 'assets',
  k: 'check',
  t: 'play',
  e: 'export',
};

export function parseRoute(hash: string): Route {
  const m = ROUTE.exec(hash);
  if (!m) return {};
  const [, dir, letter, id, node] = m;
  const page = letter ? PAGES[letter] : 'overview';
  if (!dir || !page || ((page === 'flow' || page === 'chapter') && !id)) return {};
  return {
    dir,
    page,
    ...(page === 'flow' && id ? { flowId: id } : {}),
    ...(page === 'chapter' && id ? { chapterId: id } : {}),
    ...(page === 'characters' && id ? { characterId: id } : {}),
    ...(page === 'play' && id ? { playFlow: id } : {}),
    ...(page === 'flow' && node ? { nodeId: decodeURIComponent(node) } : {}),
  };
}

export const projectHref = (dir: string) => `#/p/${dir}`;
export const flowHref = (dir: string, flowId: string, nodeId?: string) =>
  `#/p/${dir}/f/${flowId}${nodeId ? `?node=${encodeURIComponent(nodeId)}` : ''}`;
export const chapterHref = (dir: string, chapterId: string) => `#/p/${dir}/ch/${chapterId}`;
export const charactersHref = (dir: string, id?: string) => `#/p/${dir}/c${id ? `/${id}` : ''}`;
export const settingsHref = (dir: string) => `#/p/${dir}/s`;
export const assetsHref = (dir: string) => `#/p/${dir}/a`;
export const checkHref = (dir: string) => `#/p/${dir}/k`;
export const playHref = (dir: string, flowId?: string) => `#/p/${dir}/t${flowId ? `/${flowId}` : ''}`;
export const exportHref = (dir: string) => `#/p/${dir}/e`;
