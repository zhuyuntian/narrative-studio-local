import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function parseArgs(argv: readonly string[]) {
  const args = argv.filter((a) => a !== '--');
  const value = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  return {
    value,
    flag: (name: string) => args.includes(name),
    number(name: string, fallback: number) {
      const v = Number(value(name) ?? NaN);
      return Number.isFinite(v) ? v : fallback;
    },
    /** 第一个不属于任何选项的参数 */
    positional: (withValue: readonly string[]) =>
      args.find((a, i) => !a.startsWith('--') && !withValue.includes(args[i - 1] ?? '')),
  };
}
