import { useRef, useState } from 'react';
import { FolderInput, Plus, Trash2 } from 'lucide-react';
import type { ProjectSummary } from '@studio/server/contract';
import { Badge } from '@studio/ui/components/badge';
import { Button } from '@studio/ui/components/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@studio/ui/components/card';
import { api } from '../api.ts';
import { moduleName } from '../labels.ts';
import { Confirm } from '../ui/parts.tsx';
import { useLoad } from '../useLoad.ts';
import { NewProject } from './NewProject.tsx';

const open = (dir: string) => {
  window.location.hash = `#/p/${dir}`;
};

export function Health({ errors, warnings }: { errors: number; warnings: number }) {
  if (errors) return <Badge variant="destructive">{errors} 个错误</Badge>;
  if (warnings)
    return (
      <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-400">
        {warnings} 条警告
      </Badge>
    );
  return <Badge variant="secondary">检查通过</Badge>;
}

function ProjectCard({ project, onDelete }: { project: ProjectSummary; onDelete(): void }) {
  return (
    <a href={`#/p/${project.dir}`} className="group block no-underline outline-none">
      <Card className="h-full transition-shadow group-hover:ring-primary/50 group-focus-visible:ring-2 group-focus-visible:ring-ring">
        <CardHeader>
          <CardTitle>{project.name}</CardTitle>
          <CardDescription>
            {project.chapters
              ? `${project.chapters} ${project.terms.chapter} · ${project.flows} ${project.terms.section}`
              : `${project.flows} 张剧情图`}{' '}
            · {project.characters} 个角色
          </CardDescription>
          <CardAction>
            <Health errors={project.errors} warnings={project.warnings} />
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-1.5">
            {project.modules.length ? (
              project.modules.map((m) => (
                <Badge variant="outline" key={m}>
                  {moduleName(m)}
                </Badge>
              ))
            ) : (
              <Badge variant="outline">未启用模块</Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <p className="flex-1 text-xs text-muted-foreground">文件夹 {project.dir}</p>
            <Button
              size="icon-sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              title="删除这个工程"
              aria-label={`删除工程 ${project.name}`}
              onClick={(e) => {
                // 卡片本身是链接：别顺带打开工程
                e.preventDefault();
                e.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 />
            </Button>
          </div>
        </CardContent>
      </Card>
    </a>
  );
}

export function ProjectList() {
  const projects = useLoad(api.projects);
  const info = useLoad(api.info);
  const [creating, setCreating] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const remove = async (p: ProjectSummary) => {
    setRemoveError(null);
    try {
      const { trash } = await api.removeProject(p.dir);
      setRemoved(`已删除"${p.name}"。文件夹移到了工作区的 ${trash}，需要时可以从那里拿回来。`);
      projects.reload();
    } catch (e) {
      setRemoveError((e as Error).message);
    }
  };
  const picker = useRef<HTMLInputElement | null>(null);

  const importFolder = async (files: FileList | null) => {
    if (!files?.length) return;
    setImporting(true);
    setImportError(null);
    try {
      open((await api.importFolder([...files])).dir);
    } catch (e) {
      setImportError((e as Error).message);
    } finally {
      setImporting(false);
      if (picker.current) picker.current.value = '';
    }
  };

  return (
    <section className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">我的工程</h1>
          {info.data && <p className="text-xs text-muted-foreground">工程保存在 {info.data.workspace}</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => picker.current?.click()} disabled={importing}>
            <FolderInput />
            {importing ? '正在导入…' : '导入工程文件夹'}
          </Button>
          <Button onClick={() => setCreating(true)}>
            <Plus />
            新建工程
          </Button>
          <input
            type="file"
            hidden
            multiple
            ref={(node) => {
              picker.current = node;
              node?.setAttribute('webkitdirectory', '');
            }}
            onChange={(e) => void importFolder(e.target.files)}
          />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-px">
        {importError && <p className="text-sm text-destructive">{importError}</p>}
        {removeError && <p className="text-sm text-destructive">{removeError}</p>}
        {removed && (
          <p className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
            {removed}
            <button type="button" className="ms-auto text-xs hover:text-foreground" onClick={() => setRemoved(null)}>
              知道了
            </button>
          </p>
        )}
        {creating && <NewProject onCancel={() => setCreating(false)} onCreated={open} />}
        {projects.error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            {projects.error}
            <Button variant="outline" size="sm" onClick={projects.reload}>
              重试
            </Button>
          </p>
        )}
        {projects.data?.length === 0 && !creating && (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
            还没有工程。点右上角“新建工程”开始。
          </p>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
          {projects.data?.map((p) => (
            <ProjectCard project={p} key={p.dir} onDelete={() => setDeleting(p)} />
          ))}
        </div>
      </div>
      <Confirm
        open={deleting !== null}
        title={`删除工程"${deleting?.name ?? ''}"？`}
        description={
          <>
            整个文件夹（{deleting?.dir}）会移到工作区的 .trash 文件夹里，不会真的删掉，需要时可以从那里拿回来。
            编辑器里不能撤销。
          </>
        }
        action="删除工程"
        onConfirm={() => deleting && void remove(deleting)}
        onClose={() => setDeleting(null)}
      />
    </section>
  );
}
