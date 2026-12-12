/**
 * 工程文件夹的内存形式：
 *   project.yaml            清单
 *   modules/<模块id>.yaml    模块配置
 *   characters/*.yaml       每个文件一个角色
 *   flows/**\/*.yaml         每个文件一组剧情图（列表）
 *   assets.yaml             素材清单（列表）
 *   layout/<剧情图id>.json   画布坐标（只给编辑器用，加载器忽略）
 *
 * 本文件是纯函数，浏览器里也用。
 */
import type { Issue, RawItem, RawProject } from '@studio/kernel';

export interface ProjectFiles {
  manifest: unknown;
  configs: Record<string, unknown>;
  characters: { file: string; value: unknown }[];
  flows: { file: string; values: unknown[] }[];
  assets: unknown[];
}

/** 不经磁盘直接交给内核解析（测试、导入器、编辑器用）；问题只指到文件，不带行号 */
export function toRawProject(files: ProjectFiles): RawProject {
  const item =
    (file: string) =>
    (value: unknown): RawItem => ({ value, locate: () => ({ file }) });
  return {
    manifest: item('project.yaml')(files.manifest),
    configs: Object.fromEntries(Object.entries(files.configs).map(([id, v]) => [id, item(`modules/${id}.yaml`)(v)])),
    characters: files.characters.map((c) => item(`characters/${c.file}`)(c.value)),
    flows: files.flows.flatMap((f) => f.values.map(item(`flows/${f.file}`))),
    assets: files.assets.map(item('assets.yaml')),
  };
}

const TOP_FILES = ['project.yaml', 'assets.yaml'];
const FOLDERS: Record<string, RegExp> = {
  modules: /\.ya?ml$/i,
  characters: /\.ya?ml$/i,
  flows: /\.ya?ml$/i,
  layout: /\.json$/i,
  media: /\.(mp4|webm|jpe?g|png|webp|mp3|m4a|wav|ogg)$/i,
};
/** Windows 上不能做文件名的写法 */
const BAD_SEGMENT = /[<>:"|?*\\]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const hasControlChar = (s: string) => [...s].some((c) => c.charCodeAt(0) < 32);

/** 导入时只接收工程格式认识的文件（相对工程根目录、用 / 分隔）；返回拆开的路径段，其余返回 null */
export function importableSegments(path: string): string[] | null {
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || BAD_SEGMENT.test(p) || hasControlChar(p))) return null;
  const [head = '', ...rest] = parts;
  if (!rest.length) return TOP_FILES.includes(head) ? parts : null;
  return FOLDERS[head]?.test(parts[parts.length - 1] ?? '') ? parts : null;
}

// ---------- 按文档编辑 ----------

/** 编辑器按文档读写：相对路径 → 文档内容 */
export type DocValues = Record<string, unknown>;

/** 读到的一份文档。修订号是文件内容的摘要，保存时用来发现编辑器外的改动 */
export interface DocEntry {
  revision: string;
  /** 文件写坏（YAML / JSON 语法错误）时没有内容，编辑器不得覆盖它 */
  value?: unknown;
  broken?: true;
}

export type DocKind = 'manifest' | 'assets' | 'config' | 'character' | 'flows' | 'layout';

/** 编辑器能整份写回的文档（素材文件除外）；返回它的种类，其余返回 null */
export function docKind(path: string): DocKind | null {
  const parts = importableSegments(path);
  if (!parts) return null;
  if (parts.length === 1) return parts[0] === 'project.yaml' ? 'manifest' : 'assets';
  switch (parts[0]) {
    case 'modules':
      return 'config';
    case 'characters':
      return 'character';
    case 'flows':
      return 'flows';
    case 'layout':
      return 'layout';
    default:
      return null;
  }
}

/** 与读文件夹时相同的顺序：逐级按名称比较（剧情图的先后会影响随机抽取） */
export function compareDocPaths(a: string, b: string): number {
  const x = a.split('/');
  const y = b.split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i] ?? '';
    const q = y[i] ?? '';
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

const stripFolder = (path: string) => path.slice(path.indexOf('/') + 1);

/** 把按文档存放的内容拼成工程（缺少 project.yaml 时清单为 null，由解析报错） */
export function filesFromDocs(docs: DocValues): { files: ProjectFiles; issues: Issue[] } {
  const issues: Issue[] = [];
  const files: ProjectFiles = { manifest: null, configs: {}, characters: [], flows: [], assets: [] };
  const list = (path: string, value: unknown): unknown[] => {
    if (value == null) return [];
    if (Array.isArray(value)) return value;
    issues.push({ severity: 'error', where: path, message: '文件顶层应为列表（每项以 "- " 开头）', loc: { file: path } });
    return [];
  };
  for (const path of Object.keys(docs).sort(compareDocPaths)) {
    const value = docs[path];
    switch (docKind(path)) {
      case 'manifest':
        files.manifest = value ?? null;
        break;
      case 'assets':
        files.assets = list(path, value);
        break;
      case 'config':
        files.configs[stripFolder(path).replace(/\.ya?ml$/i, '')] = value;
        break;
      case 'character':
        files.characters.push({ file: stripFolder(path), value });
        break;
      case 'flows':
        files.flows.push({ file: stripFolder(path), values: list(path, value) });
        break;
      default:
        break;
    }
  }
  return { files, issues };
}
