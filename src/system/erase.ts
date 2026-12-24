import { vfs } from './filesystem';
import { storage } from './settings';

let restarting = false;
/** True once a restart has begun, when "unsaved changes" warnings would only get in the way. */
export const isRestarting = (): boolean => restarting;

/** Reload without letting this page write any of its state back on the way out. */
export function restart(): void {
  if (restarting) return;
  restarting = true;
  storage.freeze(true);
  location.reload();
}

/**
 * Return NexoOS to its first run. The disk goes first and in one step: if that fails, nothing has
 * been lost and the caller reports it. Other tabs are told last, once there is nothing old left for
 * them to load. A tab that misses the message still cannot write, because its epoch is out of date.
 */
export async function eraseEverything(): Promise<void> {
  const epoch = crypto.randomUUID();
  storage.freeze(true);
  try {
    await vfs().reset(epoch);
  } catch (error) {
    storage.freeze(false);
    throw error;
  }
  storage.erase(epoch);
  vfs().announceReset();
  restart();
}
