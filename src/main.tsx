import { createRoot } from 'react-dom/client';
import '@/theme/index.css';
import { savingData, startDelivery } from '@/lib/delivery';
import { loadPartsWhenIdle } from '@/lib/parts';
import { Shell, syncArea } from '@/shell/Shell';
import { restart } from '@/system/erase';
import { mountFilesystem, vfs } from '@/system/filesystem';
import { notify } from '@/system/notifications';
import { restoreSession } from '@/system/session';
import { storage } from '@/system/settings';
import { errorText } from '@/fs/errors';

async function boot(): Promise<void> {
  const { firstRun, persistent } = await mountFilesystem();
  // Another tab may erase everything at any moment, including while this one was starting.
  vfs().onReset = restart;
  if (storage.isStale()) return restart();
  syncArea();
  const restored = restoreSession();
  createRoot(document.getElementById('root')!).render(<Shell />);
  document.getElementById('boot')?.classList.add('done');
  setTimeout(() => document.getElementById('boot')?.remove(), 400);

  if (firstRun && !restored) {
    notify({ title: 'Welcome to NexoOS', body: `${matchMedia('(pointer: coarse)').matches ? 'Tap the logo in the corner' : 'Press Ctrl+Space'} for Activities, or let the guide show you around.`, action: { label: 'Show me around', do: ['system.guide'] } });
  }
  if (!persistent) {
    notify({ title: 'Files will not be saved', body: 'This browser is blocking storage, so everything disappears when the tab closes.', tone: 'error' });
  }
  startDelivery();
  if (!savingData()) void loadPartsWhenIdle();
}

declare global {
  interface Window { __nexoBooted?: boolean }
}

// The CDN loader commits to one source before running anything, so this only guards against misuse.
if (!window.__nexoBooted) {
  window.__nexoBooted = true;
  boot().catch((error: unknown) => {
    console.error(error);
    const status = document.getElementById('boot-status');
    if (status) status.textContent = `NexoOS could not start: ${errorText(error)}`;
  });
}
