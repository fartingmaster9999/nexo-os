import { isTextMime } from '@/fs/mime';
import * as icons from '@/ui/app-icons';
import type { AppManifest } from './types';

/** The application registry. Adding an app means adding a folder and one entry here. */
export const APPS: readonly AppManifest[] = [
  {
    id: 'files', name: 'Files', description: 'Browse and organize your files', keywords: ['folder', 'explorer', 'nautilus', 'finder', 'trash'],
    icon: icons.FilesIcon, size: { width: 880, height: 560 }, minSize: { width: 420, height: 300 },
    load: () => import('./files/FilesApp'),
  },
  {
    id: 'browser', name: 'Browser', description: 'Open web pages that allow embedding', keywords: ['web', 'internet', 'www', 'html'],
    icon: icons.BrowserIcon, size: { width: 1000, height: 660 }, minSize: { width: 420, height: 320 }, opens: ['text/html'],
    load: () => import('./browser/BrowserApp'),
  },
  {
    id: 'terminal', name: 'Terminal', description: 'Simulated shell for your files', keywords: ['shell', 'console', 'command', 'bash'],
    icon: icons.TerminalIcon, size: { width: 760, height: 480 }, minSize: { width: 340, height: 220 }, needs: ['actions'],
    load: () => import('./terminal/TerminalApp'),
  },
  {
    id: 'editor', name: 'Text Editor', description: 'Text, code and Markdown with a live preview', keywords: ['write', 'code', 'gedit', 'markdown'],
    icon: icons.EditorIcon, size: { width: 780, height: 580 }, minSize: { width: 380, height: 260 }, uniqueBy: 'path',
    opens: ['text/', 'application/json', 'application/xml'],
    load: () => import('./editor/EditorApp'),
  },
  {
    id: 'notes', name: 'Notes', description: 'Quick notes that save themselves', keywords: ['memo', 'sticky', 'todo'],
    icon: icons.NotesIcon, size: { width: 780, height: 540 }, minSize: { width: 340, height: 300 }, singleton: true,
    load: () => import('./notes/NotesApp'),
  },
  {
    id: 'calculator', name: 'Calculator', description: 'Arithmetic with a running history', keywords: ['math', 'sum', 'numbers'],
    icon: icons.CalculatorIcon, size: { width: 340, height: 520 }, minSize: { width: 280, height: 440 },
    load: () => import('./calculator/CalculatorApp'),
  },
  {
    id: 'monitor', name: 'System Monitor', description: 'Running apps, performance and storage', keywords: ['task manager', 'process', 'performance', 'memory', 'kill'],
    icon: icons.MonitorIcon, size: { width: 740, height: 540 }, minSize: { width: 380, height: 320 }, singleton: true,
    load: () => import('./monitor/MonitorApp'),
  },
  {
    id: 'arcade', name: 'Arcade', description: 'A first cabinet: Circuit', keywords: ['game', 'play', 'snake'],
    icon: icons.ArcadeIcon, size: { width: 640, height: 600 }, minSize: { width: 340, height: 420 }, singleton: true,
    load: () => import('./arcade/ArcadeApp'),
  },
  {
    id: 'clock', name: 'Clock', description: 'Timers, focus sessions, stopwatch and world time', keywords: ['timer', 'alarm', 'stopwatch', 'time', 'countdown', 'pomodoro'],
    icon: icons.ClockIcon, size: { width: 520, height: 560 }, minSize: { width: 320, height: 380 }, singleton: true,
    load: () => import('./clock/ClockApp'),
  },
  {
    id: 'sketch', name: 'Sketch', description: 'Draw and annotate pictures', keywords: ['draw', 'paint', 'pencil', 'canvas'],
    icon: icons.SketchIcon, size: { width: 900, height: 640 }, minSize: { width: 340, height: 360 }, uniqueBy: 'path',
    load: () => import('./sketch/SketchApp'),
  },
  {
    id: 'nexo-ai', name: 'Nexo AI', description: 'Say what you want done on this desktop', keywords: ['assistant', 'automate', 'routine', 'command'],
    icon: icons.NexoAiIcon, size: { width: 640, height: 600 }, minSize: { width: 340, height: 360 }, singleton: true, needs: ['actions'],
    load: () => import('./nexo-ai/NexoAiApp'),
  },
  {
    id: 'settings', name: 'Settings', description: 'Appearance, dock, storage and more', keywords: ['preferences', 'wallpaper', 'theme', 'accent', 'control', 'about'],
    icon: icons.SettingsIcon, size: { width: 860, height: 600 }, minSize: { width: 380, height: 340 }, singleton: true,
    load: () => import('./settings/SettingsApp'),
  },
  {
    id: 'viewer', name: 'Image Viewer', description: 'View pictures', keywords: ['photo', 'picture', 'image'],
    icon: icons.ViewerIcon, size: { width: 760, height: 560 }, minSize: { width: 320, height: 260 }, uniqueBy: 'path', hidden: true,
    opens: ['image/'],
    load: () => import('./viewer/ViewerApp'),
  },
  {
    id: 'guide', name: 'Guide', description: 'Set up NexoOS and learn your way around', keywords: [],
    icon: icons.GuideIcon, size: { width: 680, height: 690 }, minSize: { width: 320, height: 360 }, singleton: true, hidden: true,
    load: () => import('./guide/GuideApp'),
  },
];

const byId = new Map(APPS.map((app) => [app.id, app]));
export const getApp = (id: string): AppManifest | undefined => byId.get(id);

/** Apps able to open a MIME type, best match first. Any text can fall back to the editor. */
export function appsFor(mime: string): AppManifest[] {
  const matches = APPS.filter((a) => a.opens?.some((o) => (o.endsWith('/') ? mime.startsWith(o) : o === mime)));
  const editor = byId.get('editor')!;
  if (isTextMime(mime) && !matches.includes(editor)) matches.push(editor);
  return matches;
}

/** Launcher ranking: name prefix, word prefix, keywords, then substring. */
export function searchApps(query: string): AppManifest[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const score = (app: AppManifest): number => {
    const name = app.name.toLowerCase();
    if (name.startsWith(q)) return 4;
    if (name.split(' ').some((w) => w.startsWith(q))) return 3;
    if (app.keywords.some((k) => k.startsWith(q))) return 2;
    return name.includes(q) ? 1 : 0;
  };
  return APPS.filter((a) => !a.hidden).map((app) => ({ app, s: score(app) })).filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s).map((x) => x.app);
}
