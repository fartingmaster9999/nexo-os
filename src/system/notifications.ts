import { create } from 'zustand';

export interface Notification {
  id: number;
  title: string;
  body?: string;
  appId?: string;
  tone: 'info' | 'error';
  at: number;
  action?: { label: string; run: () => void };
}

interface State {
  items: Notification[];
  toasts: number[];
  unread: boolean;
}

export const useNotifications = create<State>(() => ({ items: [], toasts: [], unread: false }));
let nextId = 1;

export function notify(input: Omit<Notification, 'id' | 'at' | 'tone'> & { tone?: Notification['tone'] }): void {
  const item: Notification = { tone: 'info', ...input, id: nextId++, at: Date.now() };
  useNotifications.setState((s) => ({
    items: [item, ...s.items].slice(0, 40),
    toasts: [...s.toasts, item.id].slice(-3),
    unread: true,
  }));
}

export const hideToast = (id: number): void =>
  useNotifications.setState((s) => ({ toasts: s.toasts.filter((t) => t !== id) }));
export const dismiss = (id: number): void =>
  useNotifications.setState((s) => ({ items: s.items.filter((n) => n.id !== id), toasts: s.toasts.filter((t) => t !== id) }));
export const clearNotifications = (): void => useNotifications.setState({ items: [], toasts: [], unread: false });
export const markRead = (): void => useNotifications.setState({ unread: false, toasts: [] });
