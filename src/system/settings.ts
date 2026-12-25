import { create } from 'zustand';
import { ACCENTS, type AccentId } from '@/theme/accents';

export interface Settings {
  /** Built-in wallpaper id, or `file:/path` for an image on the virtual disk. */
  wallpaper: string;
  accent: AccentId;
  dockPosition: 'left' | 'bottom';
  dockIconSize: number;
  dockAutohide: boolean;
  pinned: string[];
  desktopIcons: boolean;
  clock24h: boolean;
  textScale: number;
  reduceMotion: boolean;
  nightLight: boolean;
  doNotDisturb: boolean;
  restoreSession: boolean;
  /** Keep earlier versions of files that are written over. */
  fileHistory: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  wallpaper: 'obsidian',
  accent: 'electric',
  dockPosition: 'left',
  dockIconSize: 40,
  dockAutohide: false,
  pinned: ['files', 'browser', 'terminal', 'editor', 'notes', 'calculator', 'arcade', 'nexo-ai', 'settings'],
  desktopIcons: true,
  clock24h: false,
  textScale: 1,
  reduceMotion: false,
  nightLight: false,
  doNotDisturb: false,
  restoreSession: true,
  fileHistory: true,
};

const KEY = 'nexo.settings';

/** Merge stored values over defaults, dropping anything unknown or of the wrong type. */
export function parseSettings(raw: string | null): Settings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  try {
    const stored = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const value = stored?.[key];
      if (typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)) out[key] = value;
    }
  } catch { /* corrupt settings fall back to defaults */ }
  const s = out as unknown as Settings;
  if (!(s.accent in ACCENTS)) s.accent = DEFAULT_SETTINGS.accent;
  if (s.dockPosition !== 'bottom') s.dockPosition = 'left';
  s.pinned = s.pinned.filter((id) => typeof id === 'string');
  s.textScale = Math.min(1.4, Math.max(0.85, s.textScale));
  s.dockIconSize = Math.min(56, Math.max(28, s.dockIconSize));
  return s;
}

const PREFIX = 'nexo.';
const EPOCH = 'nexo.epoch';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
/** Which lifetime of this device's data the page started in. Erasing everything begins a new one. */
const epoch = read(EPOCH);
let frozen = false;

const storage = {
  get: read,
  /** Ignored once the data has been erased, here or in another tab, so old state cannot come back. */
  set: (key: string, value: string) => { if (frozen || storage.isStale()) return; try { localStorage.setItem(key, value); } catch { /* storage blocked or full */ } },
  isStale: () => read(EPOCH) !== epoch,
  freeze: (on: boolean) => { frozen = on; },
  /** Remove everything NexoOS keeps here and nothing else, then start a new lifetime. */
  erase: (next: string) => {
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
      localStorage.setItem(EPOCH, next);
    } catch { /* storage blocked, so nothing was kept */ }
  },
};

export const useSettings = create<Settings>(() => parseSettings(storage.get(KEY)));
export const updateSettings = (change: Partial<Settings>): void => useSettings.setState(change);

/** Reflect settings onto the document and keep them saved. Returns a cleanup function. */
export function startSettings(): () => void {
  const osMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const apply = () => {
    const s = useSettings.getState();
    const accent = ACCENTS[s.accent];
    const root = document.documentElement;
    root.style.setProperty('--accent', accent.base);
    root.style.setProperty('--accent-fill', accent.fill);
    root.style.setProperty('--accent-on', accent.on);
    root.style.setProperty('--accent-text', accent.text);
    root.style.setProperty('--text-scale', String(s.textScale));
    root.dataset.reduceMotion = String(s.reduceMotion || osMotion.matches);
  };
  apply();
  osMotion.addEventListener('change', apply);
  // Only what changed here is written. Answering another tab would never end if it runs a different version.
  let adopting = false;
  const unsubscribe = useSettings.subscribe((s) => {
    apply();
    if (!adopting) storage.set(KEY, JSON.stringify(s));
  });
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY || !e.newValue) return;
    adopting = true;
    try { useSettings.setState(parseSettings(e.newValue)); } finally { adopting = false; }
  };
  addEventListener('storage', onStorage);
  return () => {
    osMotion.removeEventListener('change', apply);
    removeEventListener('storage', onStorage);
    unsubscribe();
  };
}

export { storage };
