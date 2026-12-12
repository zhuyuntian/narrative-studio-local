/** 不可变地读写嵌套数据：改动只复制路径上的对象，其余部分共用，便于按引用判断有没有变 */

export type Path = readonly (string | number)[];

export function getIn(root: unknown, path: Path): unknown {
  let cur = root;
  for (const key of path) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

/** value 为 undefined 时删除这个键（数组里则删除这一项） */
export function setIn(root: unknown, path: Path, value: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  const child = rest.length ? setIn(getIn(root, [key]), rest, value) : value;
  if (typeof key === 'number') {
    const list = Array.isArray(root) ? [...(root as unknown[])] : [];
    if (child === undefined) list.splice(key, 1);
    else list[key] = child;
    return list;
  }
  const obj = root && typeof root === 'object' && !Array.isArray(root) ? { ...(root as Record<string, unknown>) } : {};
  if (child === undefined) delete obj[key];
  else obj[key] = child;
  return obj;
}

export function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  const out = [...list];
  out.splice(index, 0, item);
  return out;
}

export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return [...list];
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item as T);
  return out;
}
