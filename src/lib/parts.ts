import { useCallback, useEffect, useState } from 'react';
import { loadModule } from './load-module';

/**
 * Pieces of the desktop that starting it does not need. Each is one file, like an app: it may
 * import only the core, which delivery/plugin.ts checks. Everything else gets at them through here,
 * because importing one directly would put it back into the core. A release test watches for that.
 */
const PARTS = {
  actions: () => import('@/parts/actions'),
  backup: () => import('@/parts/backup'),
  look: () => import('@/parts/look'),
  popups: () => import('@/parts/popups'),
};
export type PartName = keyof typeof PARTS;
type Parts = { [K in PartName]: Awaited<ReturnType<(typeof PARTS)[K]>> };

const loaded: Partial<Parts> = {};
const loading: Partial<Record<PartName, Promise<unknown>>> = {};

/** Load a part once. After a failure the next call tries again. */
export function loadPart<K extends PartName>(name: K): Promise<Parts[K]> {
  loading[name] ??= loadModule(`parts/${name}`, 'this part of NexoOS', PARTS[name] as () => Promise<Parts[K]>)
    .then((part) => (loaded[name] = part), (error: unknown) => { delete loading[name]; throw error; });
  return loading[name] as Promise<Parts[K]>;
}

/** A part that is certain to be there: one an app lists under `needs`. */
export function part<K extends PartName>(name: K): Parts[K] {
  const found = loaded[name];
  if (!found) throw new Error(`The part “${name}” was used before it was loaded`);
  return found;
}

/** A part for a component, once it is `wanted`. Is there from the first render if it was loaded before. */
export function usePart<K extends PartName>(name: K, wanted = true): { part: Parts[K] | undefined; error: unknown; retry: () => void } {
  const [, arrived] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!wanted || loaded[name]) return;
    let stale = false;
    setError(null);
    loadPart(name).then(() => { if (!stale) arrived(true); }, (e: unknown) => { if (!stale) setError(e); });
    return () => { stale = true; };
  }, [name, wanted, attempt]);
  return { part: loaded[name], error, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

/**
 * Fetch the parts while nothing else is going on, so that the first use of each is as quick as the
 * tenth. One at a time, and not for those who asked to save data: they load each when it is used.
 */
export async function loadPartsWhenIdle(): Promise<void> {
  const idle = () => new Promise<void>((done) => { if ('requestIdleCallback' in globalThis) requestIdleCallback(() => done(), { timeout: 5000 }); else setTimeout(done, 1500); });
  for (const name of Object.keys(PARTS) as PartName[]) {
    await idle();
    await loadPart(name).catch(() => undefined); // it is tried again, and explained, when it is needed
  }
}
