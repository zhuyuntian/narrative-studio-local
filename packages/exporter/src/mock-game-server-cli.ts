/**
 * 启动本地 Mock 游戏运行服：
 * pnpm game-server:mock [--port 4700] [--media-dir <素材目录>] [--free-chapters ch1] [--announcement "欢迎试玩"]
 */
import { resolve } from 'node:path';
import { parseArgs } from '@studio/project';
import { startMockGameServer } from './mock-game-server.ts';

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const port = args.number('--port', 4700);
  const mediaDirRaw = args.value('--media-dir');
  const announcement = args.value('--announcement');
  const freeRaw = args.value('--free-chapters');
  const freeChapters = freeRaw
    ? freeRaw
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const running = await startMockGameServer({
    port,
    ...(mediaDirRaw ? { mediaDir: resolve(mediaDirRaw) } : {}),
    ...(announcement ? { announcement } : {}),
    ...(freeChapters && freeChapters.length > 0 ? { freeChapters } : {}),
  });

  console.log(`Mock 游戏运行服已启动：${running.url}`);
  console.log(`契约文档：docs/GAME_SERVER_API.md`);
  console.log(`导出游戏时将 apiBase 填为 ${running.url} 即可联调登录、云存档、付费解锁、签名素材与全服统计。`);
}

void main();
