import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ChevronRight } from 'lucide-react';
import { standardModules } from '@studio/modules';
import type { ProjectDetail } from '@studio/server/contract';
import { api } from '../api.ts';
import { ProjectContext, type Project } from '../editor/context.ts';
import { ChapterCanvas } from '../editor/ChapterCanvas.tsx';
import { FlowEditor } from '../editor/FlowEditor.tsx';
import { chaptersOf, ordinal, sectionPlace, termsOf } from '../model/chapters.ts';
import { Overview } from '../editor/Overview.tsx';
import { Conflicts, SaveBar } from '../editor/SaveBar.tsx';
import { useCheck } from '../editor/useCheck.ts';
import {
  effectEditors,
  editorContext,
  enabledModules,
  findFlow,
  flowLabel,
  manifestOf,
  nodeEditors,
} from '../model/project.ts';
import { ProjectStore } from '../model/store.ts';
import type { PortsOf } from '../model/flow-ops.ts';
import {
  assetsHref,
  chapterHref,
  charactersHref,
  checkHref,
  exportHref,
  playHref,
  projectHref,
  settingsHref,
  type Page,
  type Route,
} from '../route.ts';
import { CheckPage } from './CheckPage.tsx';
import { ExportPage } from './ExportPage.tsx';
import { PlayPage } from './PlayPage.tsx';
import { cn } from '@studio/ui/lib/utils';
import { AssetsPage } from './AssetsPage.tsx';
import { CharactersPage } from './CharactersPage.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import { AppHeader } from '../ui/AppHeader.tsx';
import { useLoad } from '../useLoad.ts';

interface Props {
  dir: string;
  route: Route;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

const TABS: { page: Page; label: string; href(dir: string): string }[] = [
  { page: 'overview', label: '总览', href: projectHref },
  { page: 'characters', label: '角色', href: (dir) => charactersHref(dir) },
  { page: 'settings', label: '设置', href: settingsHref },
  { page: 'assets', label: '素材', href: assetsHref },
  { page: 'check', label: '检查', href: checkHref },
  { page: 'play', label: '试玩', href: (dir) => playHref(dir) },
  { page: 'export', label: '导出', href: exportHref },
];

function Workspace({ detail, route }: { detail: ProjectDetail; route: Route }) {
  const { flowId, nodeId, chapterId } = route;
  const page = route.page ?? 'overview';
  const store = useMemo(() => new ProjectStore(detail.docs, api.saver(detail.dir)), [detail]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const values = store.values();
  const { result, summary } = useCheck(values);

  const defs = useMemo(() => enabledModules(values, standardModules), [values]);
  const nodes = useMemo(() => nodeEditors(defs), [defs]);
  const effects = useMemo(() => effectEditors(defs), [defs]);
  const portsOf = useCallback<PortsOf>((node) => nodes.get(String(node.type))?.ports(node) ?? [], [nodes]);

  // 读文件时就写坏的文档：只要还是坏的，问题就一直显示
  const brokenIssues = useMemo(
    () => detail.issues.filter((i) => i.loc && state.docs[i.loc.file]?.broken),
    [detail.issues, state.docs],
  );
  const issues = useMemo(() => [...brokenIssues, ...(result?.issues ?? [])], [brokenIssues, result]);

  const project: Project = useMemo(
    () => ({
      dir: detail.dir,
      store,
      state,
      values,
      defs,
      nodeEditors: nodes,
      effectEditors: effects,
      portsOf,
      issues,
      summary,
      context: (id: string) => editorContext(values, id, summary),
    }),
    [detail.dir, store, state, values, defs, nodes, effects, portsOf, issues, summary],
  );

  // 撤销 / 重做 / 立即保存。输入框里也由编辑器接管，保证和画布上的操作在同一条撤销记录里
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) store.undo();
      else if ((key === 'z' && e.shiftKey) || key === 'y') store.redo();
      else if (key === 's') void store.flush();
      else return;
      e.preventDefault();
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!store.dirty()) return;
      void store.flush();
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onLeave);
      void store.flush();
    };
  }, [store]);

  const name = String(manifestOf(values).name ?? detail.dir);
  const terms = termsOf(values);
  const place = flowId ? sectionPlace(values, flowId) : undefined;
  const flowTitle = flowId
    ? `${place ? `${ordinal(terms.section, place.sectionIndex)} ` : ''}${flowLabel(findFlow(values, flowId)?.flow ?? {}, flowId)}`
    : null;
  const chapterIndex = chapterId ? chaptersOf(values).findIndex((c) => c.id === chapterId) : -1;
  const crumbChapter = place
    ? { id: place.chapter.id, label: `${ordinal(terms.chapter, place.chapterIndex)} ${place.chapter.title}` }
    : chapterId
      ? {
          id: chapterId,
          label:
            chapterIndex >= 0
              ? `${ordinal(terms.chapter, chapterIndex)} ${chaptersOf(values)[chapterIndex]?.title ?? ''}`
              : chapterId,
        }
      : null;
  return (
    <ProjectContext.Provider value={project}>
      <AppHeader
        crumbs={
          <>
            <ChevronRight className="size-3.5 shrink-0" />
            <a
              href={projectHref(detail.dir)}
              className="truncate font-medium text-foreground no-underline hover:underline"
            >
              {name}
            </a>
            {crumbChapter && (
              <>
                <ChevronRight className="size-3.5 shrink-0" />
                {flowId ? (
                  <a
                    href={chapterHref(detail.dir, crumbChapter.id)}
                    className="truncate text-foreground no-underline hover:underline"
                  >
                    {crumbChapter.label}
                  </a>
                ) : (
                  <span className="truncate">{crumbChapter.label}</span>
                )}
              </>
            )}
            {flowTitle && (
              <>
                <ChevronRight className="size-3.5 shrink-0" />
                <span className="truncate">{flowTitle}</span>
              </>
            )}
            <span className="ms-3 flex items-center gap-0.5">
              {TABS.map((t) => (
                <a
                  key={t.page}
                  href={t.href(detail.dir)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-sm no-underline transition-colors',
                    page === t.page
                      ? 'bg-secondary font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                  )}
                >
                  {t.label}
                </a>
              ))}
            </span>
          </>
        }
      >
        <SaveBar />
      </AppHeader>
      <Conflicts />
      {/* 各页面在剩余高度内安排标题和滚动内容。 */}
      {flowId ? (
        <FlowEditor key={flowId} flowId={flowId} nodeId={nodeId} />
      ) : chapterId ? (
        <ChapterCanvas key={chapterId} chapterId={chapterId} />
      ) : page === 'characters' ? (
        <CharactersPage characterId={route.characterId} />
      ) : page === 'assets' ? (
        <div className="min-h-0 flex-1">
          <AssetsPage />
        </div>
      ) : page === 'play' ? (
        <div className="min-h-0 flex-1">
          <PlayPage startFlow={route.playFlow} />
        </div>
      ) : page === 'check' ? (
        <main className="min-h-0 flex-1">
          <CheckPage />
        </main>
      ) : page === 'export' ? (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <ExportPage />
        </main>
      ) : (
        <main className="min-h-0 flex-1">
          {page === 'settings' ? <SettingsPage /> : <Overview path={detail.path} />}
        </main>
      )}
    </ProjectContext.Provider>
  );
}

export function ProjectPage({ dir, route }: Props) {
  const load = useCallback(() => api.project(dir), [dir]);
  const project = useLoad(load);
  if (project.error) {
    return (
      <>
        <AppHeader />
        <main className="mx-auto flex max-w-5xl flex-col gap-2 px-6 py-6 text-sm">
          <p className="text-destructive">{project.error}</p>
          <a href="#/" className="text-primary">
            返回工程列表
          </a>
        </main>
      </>
    );
  }
  if (!project.data)
    return (
      <>
        <AppHeader />
        <main className="px-6 py-6 text-sm text-muted-foreground">正在读取……</main>
      </>
    );
  return <Workspace detail={project.data} route={route} />;
}
