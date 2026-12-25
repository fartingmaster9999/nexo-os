import { create } from 'zustand';
import { storage } from './settings';
import { sharedValue } from './tabs';

/** Who asked for an action. */
export type Source = 'search' | 'assistant' | 'routine' | 'terminal' | 'desktop';

export interface Activity { at: number; source: Source; action: string; text: string; ok: boolean }

const KEY = 'nexo.activity';
const LIMIT = 100;

export function parseActivity(raw: string | null): Activity[] {
  try {
    return (JSON.parse(raw ?? '[]') as Partial<Activity>[])
      .filter((a): a is Activity => Number.isFinite(a?.at) && typeof a.source === 'string' && typeof a.action === 'string' && typeof a.text === 'string' && typeof a.ok === 'boolean')
      .slice(0, LIMIT);
  } catch {
    return [];
  }
}

/** Every action taken, newest first, so that anything done on the user's behalf can be looked up. */
export const useActivity = create<{ log: Activity[] }>(() => ({ log: parseActivity(storage.get(KEY)) }));

const update = sharedValue(KEY, { parse: parseActivity, read: () => useActivity.getState().log, adopt: (log) => useActivity.setState({ log }) });
export const logActivity = (entry: Omit<Activity, 'at'>): void => update((log) => [{ at: Date.now(), ...entry }, ...log].slice(0, LIMIT));
export const clearActivity = (): void => update(() => []);
