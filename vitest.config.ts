import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const baseline = (p: string) => fileURLToPath(new URL(`./.baseline/word_one/packages/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    // 只在一致性测试里用到：基准版 word_one 源码之间的包引用
    alias: {
      '@word-one/content-schema': baseline('content-schema/src/index.ts'),
      '@word-one/core': baseline('core/src/index.ts'),
      '@word-one/sim': baseline('sim/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
  },
});
