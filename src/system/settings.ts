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

/** Set during an erase, so the closing page cannot write its old state back. */
let erasing = false;

const storage = {
  get: (key: string) => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key: string, value: string) => { if (erasing) return; try { localStorage.setItem(key, value); } catch { /* storage blocked or full */ } },
  remove: (key: string) => { try { localStorage.removeItem(key); } catch { /* storage blocked */ } },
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
  const unsubscribe = useSettings.subscribe((s) => {
    apply();
    storage.set(KEY, JSON.stringify(s));
  });
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY && e.newValue) useSettings.setState(parseSettings(e.newValue));
  };
  addEventListener('storage', onStorage);
  return () => {
    osMotion.removeEventListener('change', apply);
    removeEventListener('storage', onStorage);
    unsubscribe();
  };
}

export { storage };

/** Forget every preference and saved session, then start again from a clean boot. */
export function eraseSettings(): void {
  erasing = true;
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('nexo.')) localStorage.removeItem(key);
    localStorage.setItem('nexo.reseed', '1');
  } catch { /* nothing stored */ }
  location.reload();
}
