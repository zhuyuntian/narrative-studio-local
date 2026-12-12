// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** 纯逻辑包：禁止浏览器 API、Node API、时间与随机（见 docs/ENGINEERING.md） */
const pureRestrictions = {
  'no-restricted-globals': [
    'error',
    ...['window', 'document', 'localStorage', 'sessionStorage', 'indexedDB', 'navigator', 'fetch', 'location'].map(
      (name) => ({ name, message: '纯逻辑包不得使用浏览器 API' }),
    ),
    ...['process', 'require', 'Buffer', '__dirname', '__filename', 'setTimeout', 'setInterval'].map((name) => ({
      name,
      message: '纯逻辑包不得使用 Node API 或定时器',
    })),
  ],
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        { group: ['node:*', 'fs', 'path', 'os', 'child_process', 'yaml'], message: '纯逻辑包不得使用 Node API 或读写文件' },
        { group: ['react', 'react-dom', 'react/*'], message: '纯逻辑包不得依赖 React' },
        { group: ['@studio/project', '@studio/importer-word-one', '@word-one/*'], message: '违反包依赖方向' },
      ],
    },
  ],
  'no-restricted-syntax': [
    'error',
    { selector: "MemberExpression[object.name='Math'][property.name='random']", message: '用种子随机，不得用 Math.random' },
    { selector: "MemberExpression[object.name='Date'][property.name='now']", message: '内核不得读取时间' },
    { selector: "NewExpression[callee.name='Date']", message: '内核不得读取时间' },
  ],
};

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '.baseline/**', '.work/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: [
      'packages/kernel/src/**/*.ts',
      'packages/modules/src/**/*.ts',
      'packages/sim/src/**/*.ts',
      'packages/runtime/src/**/*.ts',
    ],
    ignores: ['**/*.test.ts'],
    rules: pureRestrictions,
  },
  {
    // 内核不认识任何玩法模块
    files: ['packages/kernel/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*', 'fs', 'path', 'os', 'child_process', 'yaml'], message: '内核不得使用 Node API 或读写文件' },
            { group: ['@studio/*', '@word-one/*', 'react', 'react-dom'], message: '内核不得依赖模块或其他包' },
          ],
        },
      ],
    },
  },
  {
    files: [
      'packages/project/**/*.ts',
      'packages/exporter/**/*.ts',
      'packages/importer-word-one/**/*.ts',
      'apps/server/**/*.ts',
      'apps/editor/vite.config.ts',
      'apps/player/vite.config.ts',
      'packages/minigame-shell/vite.config.ts',
      'tests/**/*.ts',
      '*.config.{js,ts}',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/editor/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: '@studio/project', message: '页面只能引用 @studio/project/build 与 /files（其余依赖 Node）' },
            { name: '@studio/server', message: '页面只能引用 @studio/server/contract 里的类型' },
          ],
          patterns: [{ group: ['node:*'], message: '页面不得使用 Node API' }],
        },
      ],
    },
  },
  {
    files: ['apps/player/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ group: ['node:*', '@studio/project', '@studio/server', '@studio/exporter'], message: '播放器不得依赖 Node 或服务端包' }],
        },
      ],
    },
  },
  {
    files: ['packages/minigame-shell/src/**/*.ts'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*', 'react', 'react-dom', '@studio/project', '@studio/server', '@studio/exporter'],
              message: '小游戏运行壳不得依赖 Node、React 或服务端包',
            },
          ],
        },
      ],
    },
  },
  {
    // 界面组件：取自 web_v4，只依赖 React 与组件库，不认识任何内部包
    files: ['packages/ui/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@studio/*', 'node:*'], message: '界面组件包不得依赖内部包或 Node API' }] },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/test/**/*.ts', 'tests/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
);
