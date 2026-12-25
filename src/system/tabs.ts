import { storage } from './settings';

/**
 * A value in localStorage that every open tab adds to. Each change starts from what is stored now,
 * not from what this tab last saw, so two tabs cannot undo each other's work.
 */
export function sharedValue<T>(key: string, { parse, read, adopt, text = JSON.stringify }: {
  parse: (raw: string | null) => T;
  read: () => T;
  /** Take on a value, made here or read from storage. */
  adopt: (value: T, read: boolean) => void;
  text?: (value: T) => string;
}): (change: (now: T) => T) => void {
  let seen = storage.get(key);
  const refresh = (raw: string | null) => {
    if (raw === seen) return;
    seen = raw;
    adopt(parse(raw), true);
  };
  globalThis.addEventListener?.('storage', (e) => { if (e.key === key || e.key === null) refresh(storage.get(key)); });
  return (change) => {
    refresh(storage.get(key));
    const next = change(read());
    adopt(next, false);
    storage.set(key, text(next));
    seen = storage.get(key); // unchanged if storage is blocked, and then memory is all there is
  };
}

const HOLD = 5000;
/** A tab in view goes first, so that what happens is seen. */
const HIDDEN_WAITS = 1500;

/**
 * Do something in one of the open tabs. All of them try at about the same moment, and whoever gets
 * the lock keeps it long enough for the rest to notice. `lost` runs in the others.
 */
export function inOneTab(name: string, work: () => void, lost: () => void): void {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) return work();
  const claim = () => {
    let asked = false;
    locks.request(name, { ifAvailable: true }, async (lock) => {
      asked = true;
      if (!lock) return lost();
      work();
      await new Promise((done) => { setTimeout(done, HOLD); });
    }).catch((error: unknown) => { if (asked) console.error(error); else work(); });
  };
  if (document.hidden) setTimeout(claim, HIDDEN_WAITS);
  else claim();
}
