/**
 * 可复现随机：结果只由 (seed, cursor) 决定，游标存进状态。
 * 同一存档 + 同一操作序列 → 同一结果。
 */
export interface RngState {
  seed: number;
  cursor: number;
}

function hash32(x: number): number {
  // splitmix32
  let z = (x + 0x9e3779b9) | 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
}

/** 返回 [0, 1) 的数，并推进游标（就地修改传入的 rng） */
export function nextFloat(rng: RngState): number {
  const v = hash32((rng.seed ^ Math.imul(rng.cursor + 1, 0x27d4eb2d)) | 0) / 0x1_0000_0000;
  rng.cursor += 1;
  return v;
}

/** 按权重抽取下标；空数组返回 -1 */
export function pickWeighted(rng: RngState, weights: number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0 || total <= 0) return -1;
  let r = nextFloat(rng) * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i] ?? 0;
    if (r < 0) return i;
  }
  return weights.length - 1;
}
