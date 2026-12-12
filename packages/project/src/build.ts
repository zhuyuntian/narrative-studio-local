/** 解析、编译、校验一个工程的原始数据。纯函数，浏览器里也用 */
import {
  compileProject,
  parseProject,
  validateProject,
  hasErrors,
  type Issue,
  type ModuleDef,
  type Project,
  type RawProject,
} from '@studio/kernel';
import { standardModules } from '@studio/modules';

export interface LoadResult {
  /** 有结构错误时仍尽量编译并校验；完全无法编译时为 null */
  project: Project | null;
  issues: Issue[];
}

export function buildProject(raw: RawProject, registry: readonly ModuleDef[] = standardModules): LoadResult {
  const parsed = parseProject(raw, registry);
  const issues = [...parsed.issues];
  if (!parsed.bundle) return { project: null, issues };
  try {
    const project = compileProject(parsed.bundle, registry);
    issues.push(...validateProject(project, parsed.locate));
    return { project, issues };
  } catch (e) {
    issues.push({ severity: 'error', where: 'project', message: (e as Error).message });
    return { project: null, issues };
  }
}

export { hasErrors };

export function formatIssue(i: Issue): string {
  const tag = i.severity === 'error' ? '[错误]' : '[警告]';
  const loc = i.loc ? `${i.loc.file}${i.loc.line ? `:${i.loc.line}` : ''}` : '';
  return `${tag} ${loc ? `${loc}  ` : ''}${i.where}：${i.message}`;
}
