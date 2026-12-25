import { create } from 'zustand';
import { storage } from './settings';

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

/** Saved notifications, dropping anything malformed. */
export function parseNotifications(raw: string | null): Notification[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Notification>[];
    return list.filter((n) => typeof n?.title === 'string' && Number.isFinite(n.at)).slice(0, LIMIT).map((n, i) => {
      const ref = n.action?.do;
      const usable = typeof n.action?.label === 'string' && Array.isArray(ref) && typeof ref[0] === 'string';
      return {
        id: -1 - i, title: n.title!, at: n.at!, tone: n.tone === 'error' ? 'error' : 'info',
        ...(typeof n.body === 'string' && { body: n.body }), ...(typeof n.appId === 'string' && { appId: n.appId }),
        ...(usable && { action: { label: n.action!.label, do: ref } }),
      } as Notification;
    });
  } catch {
    return [];
  }
}

export const useNotifications = create<State>(() => ({ items: parseNotifications(storage.get(KEY)), toasts: [], unread: false }));
useNotifications.subscribe((s, before) => {
  if (s.items !== before.items) storage.set(KEY, JSON.stringify(s.items.map((n) => (n.action && !n.action.do ? { ...n, action: undefined } : n))));
});
let nextId = 1;

export function notify(input: Omit<Notification, 'id' | 'at' | 'tone'> & { tone?: Notification['tone'] }): void {
  const item: Notification = { tone: 'info', ...input, id: nextId++, at: Date.now() };
  useNotifications.setState((s) => ({
    items: [item, ...s.items].slice(0, LIMIT),
    toasts: [...s.toasts, item.id].slice(-3),
    unread: true,
  }));
}

export const hideToast = (id: number): void =>
  useNotifications.setState((s) => ({ toasts: s.toasts.filter((t) => t !== id) }));
export const dismiss = (ids: number[]): void =>
  useNotifications.setState((s) => ({ items: s.items.filter((n) => !ids.includes(n.id)), toasts: s.toasts.filter((t) => !ids.includes(t)) }));
export const clearNotifications = (): void => useNotifications.setState({ items: [], toasts: [], unread: false });
export const markRead = (): void => useNotifications.setState({ unread: false, toasts: [] });

// ── Flashes ──────────────────────────────────────────────────────────────────

interface Flash { id: number; text: string; action?: { label: string; run: () => void } }
export const useFlash = create<{ flash: Flash | null }>(() => ({ flash: null }));

/** Confirm what the user has just done, briefly, at the bottom of the screen. Not kept anywhere. */
export const flash = (text: string, action?: Flash['action']): void => useFlash.setState({ flash: { id: nextId++, text, action } });
