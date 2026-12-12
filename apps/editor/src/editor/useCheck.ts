/** 内容一变就在后台线程重跑检查（稍作延迟，连续输入时只跑最后一次） */
import { useEffect, useRef, useState } from 'react';
import type { DocValues } from '@studio/project/files';
import type { CheckResult } from '../model/check.ts';
import type { CheckSummary } from '../model/project.ts';

const DELAY = 250;

export function useCheck(values: DocValues): { result: CheckResult | null; summary: CheckSummary | null } {
  const worker = useRef<Worker | null>(null);
  const latest = useRef(0);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [summary, setSummary] = useState<CheckSummary | null>(null);

  useEffect(() => {
    const w = new Worker(new URL('../model/check.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (event: MessageEvent<CheckResult & { id: number }>) => {
      const { id, ...r } = event.data;
      if (id !== latest.current) return;
      setResult(r);
      if (r.summary) setSummary(r.summary);
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      latest.current += 1;
      worker.current?.postMessage({ id: latest.current, values });
    }, DELAY);
    return () => clearTimeout(timer);
  }, [values]);

  return { result, summary };
}
