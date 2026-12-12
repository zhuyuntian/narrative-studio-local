/** 组装服务：/api 走接口，其余交给页面处理器。只监听 127.0.0.1 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { checkRequest, handleApi, sendJson } from './api.ts';
import { HttpError } from './errors.ts';
import { Workspace } from './workspace.ts';

export type PageHandler = (req: IncomingMessage, res: ServerResponse) => void;

export interface StudioOptions {
  workspace: string;
  /** 0 表示任选空闲端口（测试用） */
  port: number;
  /** 提供编辑器页面；返回值在监听之前装好 */
  pages?: (server: Server) => Promise<PageHandler>;
}

export interface Studio {
  port: number;
  close(): Promise<void>;
}

export async function startStudio(options: StudioOptions): Promise<Studio> {
  const workspace = new Workspace(options.workspace);
  let pages: PageHandler = (_req, res) => sendJson(res, 404, { error: '没有页面' });
  let port = options.port;

  const server = createServer((req, res) => {
    try {
      checkRequest(req, port);
    } catch (e) {
      return sendJson(res, e instanceof HttpError ? e.status : 500, { error: (e as Error).message });
    }
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    if (url.pathname.startsWith('/api/')) void handleApi(workspace, req, res, url);
    else pages(req, res);
  });
  if (options.pages) pages = await options.pages(server);

  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', done);
  });
  port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
