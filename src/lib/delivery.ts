import { notify } from '@/system/notifications';

/**
 * Registers the service worker, which keeps a verified copy of every asset on this device. Once
 * warm, no interaction depends on the CDN or even on the network. See docs/DELIVERY.md.
 */
export function startDelivery(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then((registration) => {
    if (!registration) return; // some privacy tools stub the API out
    const warm = () => registration.active?.postMessage('warm');
    navigator.serviceWorker.ready.then(() => {
      const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
      if (!saveData) (window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 2000)))(warm);
    }, () => undefined);
    registration.addEventListener('updatefound', () => {
      const next = registration.installing;
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && navigator.serviceWorker.controller) {
          notify({ title: 'A new version of NexoOS is ready', body: 'It will be used the next time every NexoOS tab is closed.' });
        }
      });
    });
  }, (error: unknown) => console.warn('Offline support is unavailable.', error));
}

/** Where this copy of NexoOS was loaded from, for Settings > About. */
export const assetOrigin = (): string => {
  const { origin } = new URL(import.meta.url);
  return origin === location.origin ? 'This server' : new URL(import.meta.url).host;
};
