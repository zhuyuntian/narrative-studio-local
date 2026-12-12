import { describe, expect, it } from 'vitest';
import { applyTitles, cleanTitle, titlesFromScript } from '../packages/importer-word-one/src/titles.ts';

const md = `## 第一幕
### 第 1 场 · Day 1 早：推开 202 与左耳耳机
- 画面（\`v_open\`）：推门。
#### 分支 1：借我靠十秒（\`lin_d2_shoulder\`，Day 1 碰耳廓触发）
- 正文
### 分支 A（Day 4 夜无缝连切）· 发烧的黑夜与退稿函（\`lin_d4_fever\`）
### 第 3 场 · 两张一起（\`a\` & \`b\`）
### 共用视频的一节
- \`v_shared\`
`;
const flow = (id: string, videos: string[]) => ({
  id,
  nodes: { n: { type: 'scene', steps: videos.map((v) => ({ video: v })) } },
});
const flows = [
  flow('lin_d1_earphone', ['v_open']),
  flow('lin_d2_shoulder', []),
  flow('lin_d4_fever', []),
  flow('a', ['v_shared']),
  flow('b', ['v_shared']),
];

describe('导入时从通读剧本取剧情图标题', () => {
  it('去掉场次、分支编号和时间前缀', () => {
    expect(cleanTitle('### 第 1 场 · Day 6 晚：餐桌上的温柔醋意')).toBe('餐桌上的温柔醋意');
    expect(cleanTitle('#### 线 1：反锁的 201 房门')).toBe('反锁的 201 房门');
    expect(cleanTitle('#### 林晚告白：雨夜天台')).toBe('林晚告白：雨夜天台');
  });
  it('小标题写了 id 的直接对上；没写的靠视频对上唯一一张；对不上的不编', () => {
    const titles = titlesFromScript(
      md,
      flows.map((f) => f.id),
      flows,
    );
    expect(Object.fromEntries(titles)).toEqual({
      lin_d1_earphone: '推开 202 与左耳耳机',
      lin_d2_shoulder: '借我靠十秒',
      lin_d4_fever: '发烧的黑夜与退稿函',
    });
  });
  it('正文里的表格格子和《》列表项也算；只认完全相同的 id', () => {
    const md = [
      '| **林晚日常** | 调色蹭颜料（`lin_daily_sketch_talk`） | `lin_v_daily_sketch`：说明 |',
      '7. **《空掉的青梧二层》**（`common_end_double_regret_scene`，走廊对峙触发）',
      '| 不认识（`nobody_here`） |',
    ].join('\n');
    const ids = ['lin_daily_sketch_talk', 'common_end_double_regret_scene', 'common_end_double_regret'];
    const t = titlesFromScript(md, ids, ids.map((id) => ({ id })));
    expect(Object.fromEntries(t)).toEqual({ lin_daily_sketch_talk: '调色蹭颜料', common_end_double_regret_scene: '空掉的青梧二层' });
  });

  it('只给还没有标题的剧情图写，标题放在 id 后面', () => {
    const files = {
      manifest: {},
      configs: {},
      characters: [],
      assets: [],
      flows: [
        {
          file: 'x.yaml',
          values: [
            { id: 'a', kind: 'story' },
            { id: 'b', title: '原有' },
          ],
        },
      ],
    };
    expect(
      applyTitles(
        files,
        new Map([
          ['a', '新'],
          ['b', '不该写'],
        ]),
      ),
    ).toBe(1);
    expect(Object.keys(files.flows[0]!.values[0] as object)).toEqual(['id', 'title', 'kind']);
    expect((files.flows[0]!.values[1] as { title: string }).title).toBe('原有');
  });
});
