import { useSyncExternalStore } from 'react';
import { ProjectList } from './pages/ProjectList.tsx';
import { ProjectPage } from './pages/ProjectPage.tsx';
import { parseRoute } from './route.ts';
import { AppHeader } from './ui/AppHeader.tsx';

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

export function App() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const route = parseRoute(hash);
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      {route.dir ? (
        <ProjectPage key={route.dir} dir={route.dir} route={route} />
      ) : (
        <>
          <AppHeader crumbs={<span>本机版</span>} />
          <main className="min-h-0 flex-1">
            <div className="mx-auto h-full max-w-5xl px-6 py-6">
              <ProjectList />
            </div>
          </main>
        </>
      )}
    </div>
  );
}
