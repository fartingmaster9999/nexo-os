import { create } from 'zustand';
import { storage } from './settings';
import { sharedValue } from './tabs';

/** An action by name, as in src/shell/actions.ts. Unlike a function, it can be saved and run later. */
export type ActionRef = [id: string, args?: Record<string, string | number | boolean>];

export interface Notification {
  id: number;
  title: string;
  body?: string;
  appId?: string;
  tone: 'info' | 'error';
  at: number;
  /** A button. One that only has `run` disappears when the page reloads. */
  action?: { label: string; run?: () => void; do?: ActionRef };
}

interface State {
  items: Notification[];
  toasts: number[];
  unread: boolean;
}

const KEY = 'nexo.notifications';
const LIMIT = 40;
const JUST_NOW = 3000;

/** Saved notifications, dropping anything malformed. */
export function parseNotifications(raw: string | null): Notification[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Notification>[];
    const ids = new Set<number>();
    return list.filter((n) => typeof n?.title === 'string' && Number.isFinite(n.at)).slice(0, LIMIT).map((n, i) => {
      const ref = n.action?.do;
      const usable = typeof n.action?.label === 'string' && Array.isArray(ref) && typeof ref[0] === 'string';
      const id = Number.isSafeInteger(n.id) && !ids.has(n.id!) ? n.id! : -1 - i;
      ids.add(id);
      return {
        id, title: n.title!, at: n.at!, tone: n.tone === 'error' ? 'error' : 'info',
        ...(typeof n.body === 'string' && { body: n.body }), ...(typeof n.appId === 'string' && { appId: n.appId }),
        ...(usable && { action: { label: n.action!.label, do: ref } }),
      } as Notification;
    });
  } catch {
    return [];
  }
}

export const useNotifications = create<State>(() => ({ items: parseNotifications(storage.get(KEY)), toasts: [], unread: false }));
const update = sharedValue<Notification[]>(KEY, {
  parse: parseNotifications,
  read: () => useNotifications.getState().items,
  adopt: (list, read) => useNotifications.setState((s) => {
    // What this tab made itself is kept as it is: its button may be a function, which cannot be saved.
    const mine = new Map(s.items.map((n) => [n.id, n]));
    // Tabs that write at the same moment do not see each other. A list from storage that lacks what
    // was only just added here is from before it, and not from someone who cleared it.
    const missed = read ? s.items.filter((n) => Date.now() - n.at < JUST_NOW && !list.some((l) => l.id === n.id)) : [];
    const items = [...missed, ...list.map((n) => mine.get(n.id) ?? n)].slice(0, LIMIT);
    return { items, unread: items.length > 0 && (s.unread || items.some((n) => !mine.has(n.id))), toasts: s.toasts.filter((id) => items.some((n) => n.id === id)) };
  }),
  text: (list) => JSON.stringify(list.map((n) => (n.action && !n.action.do ? { ...n, action: undefined } : n))),
});
let lastId = 0;
/** Unique among all tabs, and rising. */
const newId = () => (lastId = Math.max(lastId + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000)));

export function notify(input: Omit<Notification, 'id' | 'at' | 'tone'> & { tone?: Notification['tone'] }): void {
  const item: Notification = { tone: 'info', ...input, id: newId(), at: Date.now() };
  update((items) => [item, ...items].slice(0, LIMIT));
  useNotifications.setState((s) => ({ toasts: [...s.toasts, item.id].slice(-3) }));
}

export const hideToast = (id: number): void =>
  useNotifications.setState((s) => ({ toasts: s.toasts.filter((t) => t !== id) }));
export const dismiss = (ids: number[]): void =>
  update((items) => items.filter((n) => !ids.includes(n.id)));
export const clearNotifications = (): void => update(() => []);
export const markRead = (): void => useNotifications.setState({ unread: false, toasts: [] });

// ── Flashes ──────────────────────────────────────────────────────────────────

interface Flash { id: number; text: string; action?: { label: string; run: () => void } }
export const useFlash = create<{ flash: Flash | null }>(() => ({ flash: null }));

/** Confirm what the user has just done, briefly, at the bottom of the screen. Not kept anywhere. */
export const flash = (text: string, action?: Flash['action']): void => useFlash.setState({ flash: { id: newId(), text, action } });

/** Copy to the real clipboard, which browsers may refuse. Resolves to whether it worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    notify({ title: 'Nothing was copied', body: 'Your browser did not allow NexoOS to use the clipboard.', tone: 'error' });
    return false;
  }
}
