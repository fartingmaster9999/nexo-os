import { restart } from '@/system/erase';
import { notify } from '@/system/notifications';
import { wmActions } from '@/wm/store';

/** Data Saver is on, so NexoOS does not download itself for offline use. */
export const savingData = (): boolean =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/**
 * Registers the service worker, which keeps a complete, verified copy of one release on this device.
 * It takes over only when it has every file, so "installed" always means "works offline". See
 * docs/DELIVERY.md.
 */
export function startDelivery(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // All or nothing: a partial copy would look like offline support without being it. An existing
  // copy stays registered, and its updates download only the files that changed.
  if (savingData() && !navigator.serviceWorker.controller) return;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((registration) => {
    if (!registration) return; // some privacy tools stub the API out
    // It may have finished installing before this page opened, or be installing right now.
    if (registration.waiting && navigator.serviceWorker.controller) offerUpdate(registration);
    registration.addEventListener('updatefound', () => {
      const next = registration.installing;
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(registration);
      });
    });
  }, (error: unknown) => console.warn('Offline support is unavailable.', error));
}

let offered = false;
/** Once is enough: accepting starts whichever release is the newest by then. */
function offerUpdate(registration: ServiceWorkerRegistration): void {
  if (offered) return;
  offered = true;
  notify({
    title: 'A new version of NexoOS is ready', body: 'It starts the next time every NexoOS tab is closed.',
    action: { label: 'Restart now', run: () => activate(registration) },
  });
}

/** Switch to the new release. The worker refuses while other tabs still run the old one. */
function activate(registration: ServiceWorkerRegistration): void {
  const later = (body: string) => notify({ title: 'NexoOS was not restarted', body, action: { label: 'Try again', run: () => activate(registration) } });
  if (wmActions.hasGuards()) return later('Save your open work first.');
  // Look now: the worker that was offered may have been replaced, or have taken over already.
  const worker = registration.waiting;
  if (!worker) return registration.installing ? later('The new version is still being saved.') : restart();
  const started = () => { if (worker.state === 'activated') restart(); };
  worker.addEventListener('statechange', started);
  const { port1, port2 } = new MessageChannel();
  const stop = (reason: string) => {
    clearTimeout(timer);
    port1.close();
    worker.removeEventListener('statechange', started);
    later(reason);
  };
  const timer = setTimeout(() => stop('The new version did not answer.'), 5000);
  port1.onmessage = (e: MessageEvent<{ ok?: boolean } | null>) => {
    if (!e.data?.ok) return stop('Close your other NexoOS tabs first.');
    clearTimeout(timer);
    port1.close();
  };
  worker.postMessage({ type: 'activate' }, [port2]);
}

/** Where this copy of NexoOS was loaded from, for Settings > About. */
export const assetOrigin = (): string => {
  const { origin } = new URL(import.meta.url);
  return origin === location.origin ? 'This server' : new URL(import.meta.url).host;
};
