/**
 * pnpm editor [--port 4600] [--workspace <目录>]
 * 启动本机服务和编辑器页面。工作区默认是仓库旁边的 studio_workspace，也可用环境变量 STUDIO_WORKSPACE 指定。
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, REPO_ROOT } from '@studio/project';
import { createServer as createVite } from 'vite';
import { startStudio } from './server.ts';

const args = parseArgs(process.argv.slice(2));
const port = args.number('--port', Number(process.env.PORT) || 4600);
const workspace = resolve(
  args.value('--workspace') ?? process.env.STUDIO_WORKSPACE ?? join(REPO_ROOT, '..', 'studio_workspace'),
);
const editorRoot = join(dirname(fileURLToPath(import.meta.url)), '../../editor');

try {
  await startStudio({
    workspace,
    port,
    async pages(server) {
      const vite = await createVite({
        root: editorRoot,
        configFile: join(editorRoot, 'vite.config.ts'),
        appType: 'spa',
        server: { middlewareMode: true, hmr: { server } },
      });
      return (req, res) => vite.middlewares(req, res);
    },
  });
  console.log(`编辑器已启动：http://localhost:${port}`);
  console.log(`工程保存在：${workspace}`);
} catch (e) {
  const busy = (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
  console.error(busy ? `端口 ${port} 已被占用，可能编辑器已经开着；或用 --port 换一个端口` : e);
  process.exit(1);
}
