/// <reference lib="webworker" />
/** 检查放在后台线程，输入时不卡界面 */
import type { DocValues } from '@studio/project/files';
import { runCheck } from './check.ts';

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (event: MessageEvent<{ id: number; values: DocValues }>) => {
  const { id, values } = event.data;
  self.postMessage({ id, ...runCheck(values) });
};
