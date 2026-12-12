/**
 * 总览：章节地图、章与节（没分章时是剧情图列表）、检查结果、角色，各占一个标签页。
 * 启用事件池的工程在章节地图里切换"地图 / 事件列表"（决策 #46）。
 */
import { Fragment, useState, type ReactNode } from 'react';
import { BookOpen, ExternalLink, Plus } from 'lucide-react';
import { asList, asText } from '@studio/kernel';
import { Badge } from '@studio/ui/components/badge';
import { cn } from '@studio/ui/lib/utils';
import { Button } from '@studio/ui/components/button';
import { Card, CardContent } from '@studio/ui/components/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@studio/ui/components/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@studio/ui/components/tabs';
import { moduleName } from '../labels.ts';
import { namesOf } from '../model/names.ts';
import { groupFlows, ordinal, termsOf } from '../model/chapters.ts';
import { characterRefs, flowLabel, flowRefs, manifestOf, type FlowRef } from '../model/project.ts';
import { issueTarget } from '../model/issues.ts';
import { chapterHref, charactersHref, checkHref, flowHref } from '../route.ts';
import { CalendarBoard } from './CalendarBoard.tsx';
import { ChapterMap } from './ChapterMap.tsx';
import { EventList } from './EventList.tsx';
import { NewChapterForm } from './FlowTree.tsx';
import { useProject } from './context.ts';
import { IssueList } from './IssueList.tsx';
import { NewFlowForm } from './NewFlowForm.tsx';
import { CharacterCards } from './CharacterCards.tsx';

/** 标签页里的一页：右上角放这一页的操作 */
function Section({
  value,
  action,
  children,
  scroll = true,
}: {
  value: Tab;
  action?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
}) {
  return (
    <TabsContent value={value} className="flex min-h-0 flex-1 flex-col pb-6">
      {action && <div className="mb-3 flex shrink-0 flex-wrap items-center justify-end gap-3">{action}</div>}
      <div className={cn('min-h-0 flex-1 p-px', scroll ? 'overflow-y-auto' : 'flex flex-col')}>{children}</div>
    </TabsContent>
  );
}

type Tab = 'map' | 'flows' | 'check' | 'characters';

/** 事件工程的章节地图里看哪一种 */
type MapView = 'map' | 'events' | 'board';

const VIEWS: { value: MapView; label: string; hint: string }[] = [
  { value: 'map', label: '地图', hint: '按天排；跳转与调用是实线，看过后、开关、活动后续是虚线' },
  { value: 'events', label: '事件列表', hint: '按时段、天数、角色、分类筛选' },
  { value: 'board', label: '日历看板', hint: '哪天哪个时段可能播什么；点剧情打开画布' },
];

/** 记住每个工程的章节地图上次看的是哪一种 */
function useMapView(dir: string): [MapView, (v: MapView) => void] {
  const key = `studio.overview.mapview.${dir}`;
  const [view, setView] = useState<MapView>(() => {
    const saved = localStorage.getItem(key);
    return saved === 'events' || saved === 'board' ? saved : 'map';
  });
  return [
    view,
    (v) => {
      localStorage.setItem(key, v);
      setView(v);
    },
  ];
}

/** 记住每个工程上次看的是哪一页 */
function useTab(dir: string, fallback: Tab): [Tab, (t: Tab) => void] {
  const key = `studio.overview.tab.${dir}`;
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem(key) as Tab | null) ?? fallback);
  return [
    tab,
    (t) => {
      localStorage.setItem(key, t);
      setTab(t);
    },
  ];
}

export function Overview({ path }: { path: string }) {
  const { dir, values, issues, nodeEditors } = useProject();
  /** 正在新建什么：剧情图、章，或某一章里的节（ch:<章>） */
  const [creating, setCreating] = useState<'flow' | 'chapter' | `ch:${string}` | null>(null);
  const manifest = manifestOf(values);
  const modules = asList(manifest.modules).map(asText);
  const flows = flowRefs(values);
  const people = characterRefs(values).filter((character) => character.id);
  const problems = (id: string) => issues.filter((i) => issueTarget(i).flowId === id);
  const pool = modules.includes('pool');
  const names = namesOf(values);
  const [stored, setTab] = useTab(dir, 'characters');
  const [savedView, setView] = useMapView(dir);
  const calendar = modules.includes('calendar');
  const views = VIEWS.filter((v) => v.value !== 'board' || calendar);
  // 关掉日历后存的"日历看板"不在了
  const view: MapView = views.some((v) => v.value === savedView) ? savedView : 'map';
  // 以前存过的"事件"页已并进章节地图
  const tab: Tab = (stored as string) === 'events' ? 'map' : stored;
  const errors = issues.filter((i) => i.severity === 'error').length;
  const groups = groupFlows(values);
  const terms = termsOf(values);

  /** 表格里的一行；place 是"第一节"这样的编号 */
  const flowRow = (f: FlowRef, place?: string) => {
    const nodes = Object.values((f.flow.nodes ?? {}) as Record<string, { type?: unknown }>);
    const unknown = nodes.filter((n) => !nodeEditors.has(asText(n.type))).length;
    const found = problems(f.id);
    const errors = found.filter((i) => i.severity === 'error').length;
    return (
      <TableRow key={`${f.path}#${f.index}`}>
        <TableCell className={place !== undefined || groups.chapters.length ? 'ps-8' : undefined}>
          <span className="flex items-center gap-2">
            {place && <span className="shrink-0 text-xs text-muted-foreground">{place}</span>}
            {f.id ? (
              <a href={flowHref(dir, f.id)} className="font-medium text-primary hover:underline">
                {flowLabel(f.flow, f.id)}
              </a>
            ) : (
              <span className="text-destructive">（缺少标识）</span>
            )}
            {f.id && f.id === manifest.entry && <Badge variant="secondary">开局</Badge>}
          </span>
        </TableCell>
        <TableCell className="font-mono text-xs text-muted-foreground">{f.id}</TableCell>
        <TableCell>{names.kind(asText(f.flow.kind))}</TableCell>
        <TableCell>
          {nodes.length}
          {unknown > 0 && <span className="text-xs text-amber-700 dark:text-amber-400">（{unknown} 个未知类型）</span>}
        </TableCell>
        <TableCell>{f.flow.status === 'draft' ? '草稿' : '可用'}</TableCell>
        <TableCell>
          <span className="flex gap-2 text-xs">
            {errors > 0 && <span className="text-destructive">{errors} 错误</span>}
            {found.length - errors > 0 && (
              <span className="text-amber-700 dark:text-amber-400">{found.length - errors} 警告</span>
            )}
          </span>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <div className="mx-auto flex h-full min-h-0 max-w-5xl flex-col px-6 pt-6">
      <header className="shrink-0">
        <h1 className="text-xl font-semibold">{asText(manifest.name) || dir}</h1>
        <p className="mb-3 text-xs text-muted-foreground">{path}</p>
        <div className="flex flex-wrap gap-1.5">
          {modules.length ? (
            modules.map((m) => (
              <Badge variant="outline" key={m}>
                {moduleName(m)}
              </Badge>
            ))
          ) : (
            <Badge variant="outline">未启用模块</Badge>
          )}
        </div>
      </header>

      <Tabs className="mt-6 min-h-0 flex-1" value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="shrink-0 overflow-x-auto overflow-y-hidden">
          <TabsTrigger value="characters">
            角色 <span className="text-xs text-muted-foreground">{people.length}</span>
          </TabsTrigger>
          <TabsTrigger value="map">章节地图</TabsTrigger>
          <TabsTrigger value="flows">
            {groups.chapters.length ? `${terms.chapter}与${terms.section}` : '剧情图'}{' '}
            <span className="text-xs text-muted-foreground">
              {groups.chapters.length
                ? `${groups.chapters.length} ${terms.chapter} · ${flows.length} ${terms.section}`
                : flows.length}
            </span>
          </TabsTrigger>
          <TabsTrigger value="check">
            检查{' '}
            {issues.length ? (
              <span className={errors ? 'text-xs text-destructive' : 'text-xs text-amber-700 dark:text-amber-400'}>
                {issues.length}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">通过</span>
            )}
          </TabsTrigger>
        </TabsList>

        <Section
          value="map"
          scroll={!pool || view === 'map'}
          action={
            <>
              {pool && (
                <div className="me-auto flex gap-1" role="radiogroup" aria-label="章节地图里看哪一种">
                  {views.map((v) => (
                    <button
                      key={v.value}
                      type="button"
                      role="radio"
                      aria-checked={view === v.value}
                      title={v.hint}
                      className={cn('mode-chip', view === v.value && 'on')}
                      onClick={() => setView(v.value)}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              )}
              {!(pool && view !== 'map') && (
                <span className="text-xs text-muted-foreground">
                  {pool ? VIEWS[0]?.hint : '跳转与调用自动连线'}，点方块在右边预览
                  {groups.chapters.length > 0 && `；点${terms.chapter}名打开${terms.chapter}画布`}
                </span>
              )}
            </>
          }
        >
          {pool && view === 'events' ? <EventList /> : pool && view === 'board' ? <CalendarBoard /> : <ChapterMap />}
        </Section>

        <Section
          value="flows"
          scroll={false}
          action={
            groups.chapters.length
              ? creating !== 'chapter' && (
                  <Button size="sm" onClick={() => setCreating('chapter')}>
                    <Plus />
                    新建{terms.chapter}
                  </Button>
                )
              : creating !== 'flow' && (
                  <Button size="sm" onClick={() => setCreating('flow')}>
                    <Plus />
                    新建剧情图
                  </Button>
                )
          }
        >
          {creating && (
            <Card className="mb-3 max-h-[50%] max-w-md shrink-0 overflow-y-auto">
              <CardContent>
                {creating === 'chapter' ? (
                  <NewChapterForm onDone={() => setCreating(null)} />
                ) : creating === 'flow' ? (
                  <NewFlowForm onDone={() => setCreating(null)} />
                ) : (
                  <NewFlowForm chapterId={creating.slice(3)} onDone={() => setCreating(null)} />
                )}
              </CardContent>
            </Card>
          )}
          <div className="min-h-0 flex-1 rounded-xl ring-1 ring-foreground/10">
            <Table containerClassName="h-full rounded-xl">
              <TableHeader>
                <TableRow>
                  <TableHead>标题</TableHead>
                  <TableHead>标识</TableHead>
                  <TableHead>分类</TableHead>
                  <TableHead>节点</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>问题</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!groups.chapters.length && flows.map((f) => flowRow(f))}
                {groups.chapters.map((g) => (
                  <Fragment key={g.chapter.id || g.index}>
                    <ChapterRow
                      title={`${ordinal(terms.chapter, g.index)} ${g.chapter.title}`}
                      summary={g.chapter.summary}
                      count={`${g.sections.length} ${terms.section}`}
                      href={chapterHref(dir, g.chapter.id)}
                      onCreate={() => setCreating(`ch:${g.chapter.id}`)}
                      createLabel={`新建${terms.section}`}
                      canvasLabel={`${terms.chapter}画布`}
                    />
                    {g.sections.map((f, i) => flowRow(f, ordinal(terms.section, i)))}
                  </Fragment>
                ))}
                {groups.chapters.length > 0 && groups.loose.length > 0 && (
                  <>
                    <ChapterRow
                      title={`未分${terms.chapter}`}
                      summary={`不属于任何${terms.chapter}，不编号；在${terms.chapter}画布里可以放进某一${terms.chapter}`}
                      count={`${groups.loose.length} ${terms.section}`}
                    />
                    {groups.loose.map((f) => flowRow(f))}
                  </>
                )}
              </TableBody>
            </Table>
          </div>
        </Section>

        <Section
          value="check"
          action={
            <a href={checkHref(dir)} className="text-sm text-primary hover:underline">
              打开检查面板
            </a>
          }
        >
          <IssueList dir={dir} issues={issues.slice(0, 8)} empty="没有问题。" />
          {issues.length > 8 && (
            <p className="text-xs text-muted-foreground">还有 {issues.length - 8} 条，在检查面板里看全部。</p>
          )}
        </Section>

        <Section
          value="characters"
          action={
            <>
              <span className="me-auto text-xs text-muted-foreground">主角优先，同类按权重从高到低排列</span>
              <a href={charactersHref(dir)} className="text-sm text-primary hover:underline">
                管理角色
              </a>
            </>
          }
        >
          {people.length ? (
            <CharacterCards characters={people} />
          ) : (
            <p className="text-sm text-muted-foreground">还没有角色。</p>
          )}
        </Section>
      </Tabs>
    </div>
  );
}

/** 章与节表格里一章的标题行 */
function ChapterRow({
  title,
  summary,
  count,
  href,
  onCreate,
  createLabel,
  canvasLabel,
}: {
  canvasLabel?: string;
  title: string;
  summary: string;
  count: string;
  href?: string;
  onCreate?: () => void;
  createLabel?: string;
}) {
  return (
    <TableRow className="bg-muted/40 hover:bg-muted/40">
      <TableCell colSpan={6}>
        <span className="flex items-center gap-2">
          <BookOpen className="size-3.5 shrink-0 text-muted-foreground" />
          {href ? (
            <a href={href} className="font-semibold text-foreground hover:underline" title={`打开${canvasLabel ?? ''}`}>
              {title}
            </a>
          ) : (
            <span className="font-semibold text-muted-foreground">{title}</span>
          )}
          <span className="text-xs text-muted-foreground">{count}</span>
          {summary && <span className="truncate text-xs text-muted-foreground">· {summary}</span>}
          <span className="flex-1" />
          {href && (
            <a href={href} className="no-underline">
              <Button size="xs" variant="ghost">
                <ExternalLink />
                {canvasLabel}
              </Button>
            </a>
          )}
          {onCreate && (
            <Button size="xs" variant="outline" onClick={onCreate}>
              <Plus />
              {createLabel}
            </Button>
          )}
        </span>
      </TableCell>
    </TableRow>
  );
}
