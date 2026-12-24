import type { AppManifest } from '@/apps/types';

const TIMEOUT = 8000;
/** After one failure, stop asking the CDN: the rest of this visit uses the page's own server. */
let cdnFailed = false;

/** Where the CDN build keeps an app's code, if this page is running from the CDN. */
function cdnUrl(id: string): string | null {
  try {
    const url = import.meta.resolve(`nexo-cdn/${id}`); // listed in the CDN build's import map only
    return url.startsWith(import.meta.url.slice(0, import.meta.url.lastIndexOf('/') + 1)) ? url : null;
  } catch {
    return null;
  }
}

/** The hash the import map gives for a file. */
function hashOf(url: string): string | undefined {
  const map = JSON.parse(document.querySelector('script[type="importmap"]')?.textContent ?? '{}') as { integrity?: Record<string, string> };
  return map.integrity?.[url];
}

/**
 * Download and verify a module without running it. The hash has to be on the link itself: WebKit
 * does not look it up in the import map, and would then run the unchecked file when it is imported.
 */
const preload = (url: string, integrity: string): Promise<boolean> => new Promise((resolve) => {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.crossOrigin = 'anonymous';
  link.integrity = integrity;
  link.href = url;
  const timer = setTimeout(() => done(false), TIMEOUT);
  const done = (ok: boolean) => {
    clearTimeout(timer);
    link.remove();
    resolve(ok);
  };
  link.onload = () => done(true);
  link.onerror = () => done(false);
  document.head.append(link);
});

/**
 * Load an app's code. If the CDN has failed since startup, the same file comes from the page's own
 * server. The import map connects that copy to the shared modules already running, so there is still
 * only one of everything. A late reply from the CDN is ignored, never run.
 */
export async function loadApp({ id, name, load }: Pick<AppManifest, 'id' | 'name' | 'load'>): ReturnType<AppManifest['load']> {
  const url = cdnUrl(id);
  if (!url) return load();
  const integrity = hashOf(url);
  if (!cdnFailed && integrity && await preload(url, integrity)) {
    // Firefox reports a blocked download as loaded, so the import can still fail.
    try { return await load(); } catch { /* use this server */ }
  }
  cdnFailed = true;
  const file = `nexo-origin/${id}`;
  return import(/* @vite-ignore */ file).catch((error: unknown) => { throw new Error(`Could not load ${name}`, { cause: error }); });
}
