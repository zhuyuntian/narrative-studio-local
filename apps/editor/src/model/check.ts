/** 检查工程：解析、编译、校验，并整理出编辑器提示要用的变量与结局列表。纯函数（在 Web Worker 里运行） */
import type { Issue } from '@studio/kernel';
import { buildProject } from '@studio/project/build';
import { filesFromDocs, toRawProject, type DocValues } from '@studio/project/files';
import type { CheckSummary } from './project.ts';

export interface CheckResult {
  issues: Issue[];
  /** 无法编译时为 null（编辑器沿用上一次的列表） */
  summary: CheckSummary | null;
}

export function runCheck(values: DocValues): CheckResult {
  const { files, issues } = filesFromDocs(values);
  try {
    const built = buildProject(toRawProject(files));
    const project = built.project;
    const summary = project
      ? {
          variables: [...project.variables.keys()],
          outcomes: project.modules.flatMap((m) => m.hooks.sim?.possibleOutcomes?.() ?? []),
          globals: [...project.globals.keys()],
        }
      : null;
    return { issues: [...issues, ...built.issues], summary };
  } catch (e) {
    return {
      issues: [...issues, { severity: 'error', where: 'project', message: (e as Error).message }],
      summary: null,
    };
  }
}
