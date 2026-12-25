import { Component, Suspense, lazy, memo, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import type { AppManifest, AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { loadModule } from '@/lib/load-module';
import { loadPart } from '@/lib/parts';
import { Button, EmptyState, Spinner } from '@/ui/controls';
import type { AppArgs } from '@/wm/core';

/** Loaded components are shared, so a second window opens without a loading state. */
const loaded = new Map<string, ComponentType<AppProps>>();
export const loadTimes = new Map<string, number>();

const lazyApp = (app: AppManifest) =>
  loaded.get(app.id) ?? lazy(async () => {
    const start = performance.now();
    const [module] = await Promise.all([loadModule(app.id, app.name, app.load), ...(app.needs ?? []).map((name) => loadPart(name))]);
    loaded.set(app.id, module.default);
    loadTimes.set(app.id, performance.now() - start);
    return module;
  });

/**
 * Loads one app and contains its failures: a crash takes down a window, never the desktop. Memoized,
 * so that moving or resizing a window does not render the app inside it again.
 */
export const AppHost = memo(function AppHost({ app, args }: { app: AppManifest; args: AppArgs }) {
  const [attempt, setAttempt] = useState(0);
  // `attempt` is a deliberate dependency: retrying needs a fresh lazy component.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const View = useMemo(() => lazyApp(app), [app, attempt]);
  return (
    <AppBoundary key={attempt} name={app.name} onRetry={() => setAttempt((n) => n + 1)}>
      <Suspense fallback={<div className="grid h-full place-items-center"><Spinner label={`Loading ${app.name}`} /></div>}>
        <View args={args} />
      </Suspense>
    </AppBoundary>
  );
});

class AppBoundary extends Component<{ name: string; onRetry: () => void; children: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override componentDidCatch(error: unknown) {
    console.error(`${this.props.name} crashed`, error);
  }
  override render() {
    if (!this.state.error) return this.props.children;
    const text = errorText(this.state.error);
    const network = /import|fetch|load/i.test(text);
    return (
      <EmptyState icon={CircleAlert} title={network ? `${this.props.name} could not be downloaded` : `${this.props.name} stopped working`}>
        <p>{network ? 'Check your connection, then try again.' : text}</p>
        <Button tone="accent" onClick={this.props.onRetry}>Try again</Button>
      </EmptyState>
    );
  }
}
