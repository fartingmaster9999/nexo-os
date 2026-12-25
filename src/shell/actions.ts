import { AppWindow, CircleX, Clock, Columns2, Copy, Expand, FilePlus, FileText, FolderOpen, FolderPlus, Grid2x2, House, Image, LayoutGrid, Maximize, Minus, Moon, NotebookPen, PanelLeft, PencilLine, Play, RotateCcw, RotateCw, Save, Settings as SettingsIcon, SunMoon, ToggleRight, Trash2, Undo2 } from 'lucide-react';
import { APPS, getApp } from '@/apps/registry';
import { FsError, errorText } from '@/fs/errors';
import { DESKTOP, HOME, TRASH, basename, dirname, isInside, normalize } from '@/fs/path';
import { formatSpan, plural } from '@/lib/format';
import type { Action, Outcome, Param, Value, Values } from '@/system/action-types';
import { logActivity, type Source } from '@/system/activity';
import { create, moveToTrash, rename, stop, transfer } from '@/system/file-actions';
import { vfs } from '@/system/filesystem';
import { launch, openEntry } from '@/system/launch';
import { flash, notify, type ActionRef } from '@/system/notifications';
import { addRoutine, useRoutines, type Routine } from '@/system/routines';
import { toSaved, type SavedWindow } from '@/system/session';
import { useSettings, type Settings } from '@/system/settings';
import { cancelTimer, focusTimer, resumeTimer, startTimer, type Timer } from '@/system/timers';
import { record, redo, settingsStep, undo, useUndo, type Step } from '@/system/undo';
import { ACCENTS } from '@/theme/accents';
import { WALLPAPERS } from '@/theme/wallpapers';
import { SHELL_SCOPE, ask } from '@/ui/dialog';
import { MAX_WORKSPACES, placing, windowsOn, type Placing } from '@/wm/core';
import type { SnapZone, Split } from '@/wm/geometry';
import { recentlyClosed, useWm, wmActions } from '@/wm/store';
import { canFullscreen, restartSafely, toggleFullscreen } from './power';
import { shell } from './state';

// ── What values look like ────────────────────────────────────────────────────

const appParam = (about: string, optional = false): Param => ({ type: 'choice', about, optional, choices: () => APPS.filter((a) => !a.hidden).map((a) => ({ value: a.id, label: a.name })) });
const choice = (about: string, options: Record<string, string>, optional = false): Param => ({ type: 'choice', about, optional, choices: () => Object.entries(options).map(([value, label]) => ({ value, label })) });
const names = (table: Record<string, { name: string }>) => Object.fromEntries(Object.entries(table).map(([id, { name }]) => [id, name]));

const ZONES: Record<SnapZone, string> = {
  maximized: 'the whole screen', left: 'the left half', right: 'the right half',
  'top-left': 'the top left', 'top-right': 'the top right', 'bottom-left': 'the bottom left', 'bottom-right': 'the bottom right',
};
const SWITCHES = {
  nightLight: 'Night light', doNotDisturb: 'Do not disturb', reduceMotion: 'Reduce motion', dockAutohide: 'Hide the dock automatically',
  desktopIcons: 'Desktop icons', clock24h: '24-hour clock', restoreSession: 'Reopen windows at startup', fileHistory: 'File history',
} as const satisfies Partial<Record<keyof Settings, string>>;
export const SETTINGS_PANES = { appearance: 'Appearance', desktop: 'Desktop', dock: 'Dock', accessibility: 'Accessibility', keyboard: 'Keyboard', storage: 'Storage', about: 'About' };

const quote = (path: Value | undefined) => `“${path === HOME ? 'Home' : path === DESKTOP ? 'Desktop' : basename(String(path))}”`;
const appName = (id: Value | undefined) => getApp(String(id))?.name ?? 'app';

// ── Windows ──────────────────────────────────────────────────────────────────

/** Someone telling Nexo AI to close "this window" means the one behind Nexo AI. */
const front = (source?: Source) => windowsOn(useWm.getState(), useWm.getState().workspace).filter((w) => !w.minimized && !(source === 'assistant' && w.appId === 'nexo-ai')).at(-1);
/** The window meant by an optional app name: its front one, or simply the front one. */
function pick(app: Value | undefined, source?: Source): string {
  const s = useWm.getState();
  const mine = app ? s.order.map((id) => s.windows[id]!).findLast((w) => w.appId === app && !w.closing) : front(source);
  if (!mine) throw new Error(app ? `${appName(app)} is not open` : 'No window is open here');
  return mine.id;
}
const target = (args: Values) => (args.app ? appName(args.app) : 'the front window');
const hasWindow = () => front() !== undefined;

/** Put these windows, and the lines between tiles on these workspaces, back. Whatever has closed since is left out. */
const layoutStep = (places: Record<string, Placing>, splits: Record<number, Split | undefined>): Step => async () => {
  const s = useWm.getState();
  const here = Object.fromEntries(Object.entries(places).filter(([id]) => s.windows[id]));
  const back = layoutStep(Object.fromEntries(Object.keys(here).map((id) => [id, placing(s.windows[id]!)])), Object.fromEntries(Object.keys(splits).map((n) => [n, s.splits[Number(n)]])));
  wmActions.putBack(here, splits);
  return back;
};
/** Move windows about. Only what that changed is remembered, so undo leaves the rest where it is by then. */
const arrange = (work: () => void, text: string): Outcome => {
  const before = useWm.getState();
  work();
  const after = useWm.getState();
  const moved = Object.entries(before.windows).filter(([id, was]) => {
    const now = after.windows[id];
    return now && (now.rect !== was.rect || now.snap !== was.snap || now.minimized !== was.minimized || now.workspace !== was.workspace);
  });
  const lines = Array.from({ length: MAX_WORKSPACES }, (_, n) => n).filter((n) => before.splits[n] !== after.splits[n]);
  return {
    text,
    ...((moved.length || lines.length) && { undo: layoutStep(Object.fromEntries(moved.map(([id, w]) => [id, placing(w)])), Object.fromEntries(lines.map((n) => [n, before.splits[n]]))) }),
  };
};
const settle = async (change: Partial<Settings>, text: string): Promise<Outcome> => ({ text, undo: await settingsStep(change)() });

/** Take a timer away again, and set it going once more on redo, if its time is not over by then. */
const timerStep = (id: string, before?: Timer): Step => async () => {
  const gone = cancelTimer(id);
  if (!gone) throw new Error('This timer has already gone off');
  if (before && before.at > Date.now()) resumeTimer(before);
  return async () => { resumeTimer(gone); return timerStep(id, before); };
};

/** Windows of this workspace as a routine remembers them. Nexo AI is where routines are made, not part of one. */
export function captureDesktop(): Pick<Routine, 'windows' | 'split'> {
  const s = useWm.getState();
  return { windows: windowsOn(s, s.workspace).filter((w) => w.appId !== 'nexo-ai').map(toSaved), split: s.splits[s.workspace] };
}

function openWindows(windows: SavedWindow[], split: Routine['split']): void {
  const s = useWm.getState();
  const taken = new Set(Object.values(s.windows).filter((w) => !w.closing).map((w) => w.workspace));
  let workspace = Array.from({ length: MAX_WORKSPACES }, (_, i) => i).find((i) => !taken.has(i)) ?? s.workspace;
  if (!taken.has(s.workspace)) workspace = s.workspace;
  for (const { appId, args, ...place } of windows) {
    const id = launch(appId, args, { ...place, workspace });
    // An app that allows one window may have been open already, somewhere else.
    if (!id || useWm.getState().windows[id]?.workspace === workspace) continue;
    wmActions.sendToWorkspace(id, workspace);
    wmActions.move(id, place.rect);
    if (place.snap) wmActions.snap(id, place.snap);
  }
  if (split) wmActions.split(workspace, split);
  wmActions.switchWorkspace(workspace);
}

/** Run a routine from the top. It stops at the first step that fails or is turned down. */
export async function runRoutine(routine: Routine, source?: Source): Promise<Outcome> {
  if (running.has(routine.id)) throw new Error(source === 'routine' ? 'This routine starts itself' : 'This routine is already running');
  if (!running.size) stepsLeft = MOST_STEPS;
  running.add(routine.id);
  try {
    if (routine.windows.length) openWindows(routine.windows, routine.split);
    for (const [id, args] of routine.steps) {
      if (stepsLeft-- <= 0) throw new Error(`Stopped after ${MOST_STEPS} steps`);
      const result = await perform(id, args, 'routine');
      if (!result.ok) throw new (result.declined ? Declined : Error)(`Stopped at “${describe(id, args)}”. ${result.text}`);
    }
    return { text: `Ran ${routine.name}` };
  } finally {
    running.delete(routine.id);
  }
}
const running = new Set<string>();
/** Routines can run routines. A few that do could otherwise add up to thousands of steps. */
const MOST_STEPS = 100;
let stepsLeft = 0;
const routineChoices = (): Param => ({ type: 'choice', about: 'Which routine', choices: () => useRoutines.getState().routines.map((r) => ({ value: r.id, label: r.name })) });

// ── Files ────────────────────────────────────────────────────────────────────

/** Actions work inside the home folder only. The rest of the disk is for Files and Terminal. */
const own = (path: Value | undefined): string => {
  const at = String(path);
  if (at !== HOME && !isInside(at, HOME)) throw new Error('This is outside your home folder');
  if (at === TRASH || isInside(at, TRASH)) throw new Error('This is in the trash');
  return at;
};
const folder = (args: Values) => own(args.folder ?? DESKTOP);

// ── The list ─────────────────────────────────────────────────────────────────

export const ACTIONS: readonly Action[] = [
  {
    id: 'app.open', title: 'Open an app', icon: AppWindow, risk: 'view', keywords: 'launch start run', offers: () => [],
    params: { app: appParam('Which app') }, say: (a) => `Open ${appName(a.app)}`,
    run: (a) => { launch(String(a.app)); },
  },
  {
    id: 'window.tile', title: 'Tile a window', icon: Columns2, risk: 'view', keywords: 'snap split half side', available: hasWindow,
    params: { zone: choice('Where', ZONES), app: appParam('The app whose window to move. The front window otherwise', true) },
    offers: () => (['left', 'right'] as const).map((zone) => ({ title: `Tile window on ${ZONES[zone]}`, args: { zone } })),
    say: (a) => `Tile ${target(a)} on ${ZONES[a.zone as SnapZone]}`,
    run: (a, by) => { const id = pick(a.app, by); return arrange(() => { wmActions.focus(id); wmActions.snap(id, a.zone as SnapZone); }, 'Tiled'); },
  },
  { id: 'window.tileAll', title: 'Tile all windows', icon: Grid2x2, risk: 'view', keywords: 'arrange grid organize side by side', available: hasWindow, run: () => arrange(wmActions.tileAll, 'Tiled the windows here') },
  {
    id: 'window.maximize', title: 'Maximize window', icon: Maximize, risk: 'view', keywords: 'full size bigger', available: hasWindow,
    params: { app: appParam('The front window otherwise', true) }, say: (a) => `Maximize ${target(a)}`,
    run: (a, by) => { const id = pick(a.app, by); return arrange(() => { wmActions.focus(id); wmActions.snap(id, 'maximized'); }, 'Maximized'); },
  },
  {
    id: 'window.minimize', title: 'Minimize window', icon: Minus, risk: 'view', keywords: 'hide', available: hasWindow,
    params: { app: appParam('The front window otherwise', true) }, say: (a) => `Minimize ${target(a)}`,
    run: (a, by) => { const id = pick(a.app, by); return arrange(() => wmActions.minimize(id), 'Minimized'); },
  },
  {
    id: 'window.close', title: 'Close window', icon: CircleX, risk: 'view', keywords: 'quit exit', available: hasWindow,
    params: { app: appParam('Close every window of this app. The front window otherwise', true) }, say: (a) => (a.app ? `Close ${appName(a.app)}` : 'Close the front window'),
    run: async (a, by) => {
      const one = pick(a.app, by);
      // Apps with unsaved work ask first, and may stay open.
      for (const id of a.app ? useWm.getState().order : [one]) {
        const w = useWm.getState().windows[id];
        if (w && !w.closing && (!a.app || w.appId === a.app) && !await wmActions.close(id)) throw new Declined(`${appName(w.appId)} is still open`);
      }
      return { text: a.app ? `Closed ${appName(a.app)}` : 'Closed the window' };
    },
  },
  {
    id: 'window.closeAll', title: 'Close all windows', icon: CircleX, risk: 'view', keywords: 'quit everything', available: () => Object.keys(useWm.getState().windows).length > 0,
    params: { except: appParam('An app to leave open', true) }, say: (a) => (a.except ? `Close everything except ${appName(a.except)}` : 'Close all windows'),
    run: async (a) => {
      let [closed, open] = [0, 0];
      for (const id of useWm.getState().order) {
        const w = useWm.getState().windows[id];
        if (!w || w.closing || w.appId === a.except) continue;
        if (await wmActions.close(id)) closed++;
        else open++;
      }
      if (open) throw new Declined(`Closed ${plural(closed, 'window')}. ${open} ${open === 1 ? 'is' : 'are'} still open`);
      return { text: `Closed ${plural(closed, 'window')}` };
    },
  },
  {
    id: 'window.reopen', title: 'Reopen closed window', icon: RotateCcw, risk: 'view', keywords: 'restore last undo close', available: () => recentlyClosed.length > 0,
    run: () => {
      const w = recentlyClosed.pop();
      if (!w) throw new Error('No window has been closed');
      const { appId, args, ...place } = toSaved(w);
      launch(appId, args, { ...place, minimized: false, workspace: useWm.getState().workspace });
      return { text: `Reopened ${w.title}` };
    },
  },
  { id: 'desktop.show', title: 'Show the desktop', icon: House, risk: 'view', keywords: 'hide minimize all windows', run: () => arrange(wmActions.toggleDesktop, 'Done') },
  {
    id: 'workspace.go', title: 'Go to a workspace', icon: LayoutGrid, risk: 'view', keywords: 'switch desktop',
    params: { number: { type: 'number', whole: true, min: 1, max: MAX_WORKSPACES, about: 'Counted from 1' } },
    offers: () => Array.from({ length: useWm.getState().workspaceCount }, (_, i) => i).filter((i) => i !== useWm.getState().workspace).map((i) => ({ title: `Go to workspace ${i + 1}`, args: { number: i + 1 } })),
    say: (a) => `Go to workspace ${a.number}`,
    run: (a) => { wmActions.switchWorkspace(Number(a.number) - 1); },
  },
  {
    id: 'window.send', title: 'Move window to a workspace', icon: LayoutGrid, risk: 'view', keywords: 'send', available: hasWindow, offers: () => [],
    params: { number: { type: 'number', whole: true, min: 1, max: MAX_WORKSPACES, about: 'Counted from 1' }, app: appParam('The front window otherwise', true) },
    say: (a) => `Move ${target(a)} to workspace ${a.number}`,
    run: (a, by) => { const id = pick(a.app, by); return arrange(() => wmActions.sendToWorkspace(id, Number(a.number) - 1), 'Moved'); },
  },

  {
    id: 'file.open', title: 'Open a file or folder', icon: FolderOpen, risk: 'view', offers: () => [],
    params: { path: { type: 'path', about: 'What to open' } }, say: (a) => `Open ${quote(a.path)}`,
    run: async (a) => { shell.closeOverview(); await openEntry(String(a.path)); },
  },
  {
    id: 'file.folder', title: 'New folder on the desktop', icon: FolderPlus, risk: 'change', keywords: 'create make directory',
    params: { name: { type: 'text', about: 'Its name', max: 120, optional: true }, folder: { type: 'path', about: 'Where. The desktop otherwise', optional: true } },
    say: (a) => `Create the folder “${a.name ?? 'New folder'}” in ${quote(a.folder ?? DESKTOP)}`,
    run: async (a) => {
      const dir = folder(a);
      return { text: `Created ${quote(await create(dir, String(a.name ?? await vfs().freeName(dir, 'New folder')), 'directory'))}` };
    },
  },
  {
    id: 'file.create', title: 'New text file on the desktop', icon: FilePlus, risk: 'change', keywords: 'create make document write',
    params: { name: { type: 'text', about: 'Its name', max: 120, optional: true }, folder: { type: 'path', about: 'Where. The desktop otherwise', optional: true }, text: { type: 'text', about: 'What it says', max: 100_000, optional: true } },
    say: (a) => `Create “${a.name ?? 'Untitled.txt'}” in ${quote(a.folder ?? DESKTOP)}${a.text ? ` containing “${String(a.text).slice(0, 60)}”` : ''}`,
    run: async (a) => {
      const dir = folder(a);
      const path = await create(dir, String(a.name ?? await vfs().freeName(dir, 'Untitled.txt')), 'file', String(a.text ?? ''));
      await openEntry(path);
      return { text: `Created ${quote(path)}` };
    },
  },
  {
    id: 'file.move', title: 'Move a file or folder', icon: FolderOpen, risk: 'change', offers: () => [],
    params: { path: { type: 'path', about: 'What to move' }, folder: { type: 'path', about: 'The folder to put it in' } },
    say: (a) => `Move ${quote(a.path)} to ${quote(a.folder)}`,
    run: async (a) => {
      const [path, to] = [own(a.path), own(a.folder)];
      if (dirname(path) === to) return { text: `${quote(path)} is already there` };
      await transfer([path], to, 'move', stop);
      return { text: `Moved ${quote(path)} to ${quote(to)}` };
    },
  },
  {
    id: 'file.copy', title: 'Copy a file or folder', icon: Copy, risk: 'change', offers: () => [],
    params: { path: { type: 'path', about: 'What to copy' }, folder: { type: 'path', about: 'The folder to put the copy in' } },
    say: (a) => `Copy ${quote(a.path)} to ${quote(a.folder)}`,
    run: async (a) => {
      const [made] = await transfer([own(a.path)], own(a.folder), 'copy', stop);
      return { text: `Made ${quote(made)}` };
    },
  },
  {
    id: 'file.rename', title: 'Rename a file or folder', icon: PencilLine, risk: 'change', offers: () => [],
    params: { path: { type: 'path', about: 'What to rename' }, name: { type: 'text', about: 'Its new name', max: 120 } },
    say: (a) => `Rename ${quote(a.path)} to “${a.name}”`,
    run: async (a) => ({ text: `Renamed to ${quote(await rename(own(a.path), String(a.name)))}` }),
  },
  {
    id: 'file.trash', title: 'Move a file to the trash', icon: Trash2, risk: 'change', offers: () => [],
    params: { path: { type: 'path', about: 'What to throw away' } }, say: (a) => `Move ${quote(a.path)} to the trash`,
    run: async (a) => {
      const path = own(a.path);
      await moveToTrash([path], stop);
      return { text: `Moved ${quote(path)} to the trash` };
    },
  },
  {
    id: 'trash.empty', title: 'Empty the trash', icon: Trash2, risk: 'danger', keywords: 'delete forever clean',
    say: () => 'Permanently delete everything in the trash',
    run: async () => { await vfs().emptyTrash(); return { text: 'The trash is empty' }; },
  },
  {
    id: 'note.create', title: 'New note', icon: NotebookPen, risk: 'change', keywords: 'write memo jot', params: { text: { type: 'text', about: 'What it says', max: 100_000, optional: true } },
    say: (a) => (a.text ? `Write the note “${String(a.text).slice(0, 60)}”` : 'Start a new note'),
    run: async (a) => {
      const dir = `${HOME}/Documents/Notes`;
      await vfs().mkdir(dir, { recursive: true });
      const path = await create(dir, await vfs().freeName(dir, `Note ${new Date().toLocaleDateString('en-CA')}.md`), 'file', String(a.text ?? ''));
      launch('notes', { note: (await vfs().stat(path)).id });
      return { text: 'Made a new note' };
    },
  },

  {
    id: 'settings.open', title: 'Settings', icon: SettingsIcon, risk: 'view', keywords: 'preferences options',
    params: { pane: choice('Which page', SETTINGS_PANES) },
    offers: () => Object.entries(SETTINGS_PANES).map(([pane, label]) => ({ title: `${label} settings`, args: { pane }, keywords: PANE_WORDS[pane] })),
    say: (a) => `Open ${SETTINGS_PANES[a.pane as keyof typeof SETTINGS_PANES]} settings`,
    run: (a) => { launch('settings', { pane: String(a.pane) }); },
  },
  {
    id: 'settings.switch', title: 'Turn a setting on or off', icon: ToggleRight, risk: 'change', params: { setting: choice('Which setting', SWITCHES), on: { type: 'boolean', about: 'On or off' } },
    offers: () => Object.entries(SWITCHES).map(([setting, label]) => {
      const on = !useSettings.getState()[setting as keyof typeof SWITCHES];
      return { title: `Turn ${on ? 'on' : 'off'} ${label[0]!.toLowerCase()}${label.slice(1)}`, args: { setting, on }, keywords: `toggle ${SWITCH_WORDS[setting] ?? ''}` };
    }),
    say: (a) => `Turn ${a.on ? 'on' : 'off'} ${SWITCHES[a.setting as keyof typeof SWITCHES].toLowerCase()}`,
    run: (a) => settle({ [String(a.setting)]: a.on }, `${SWITCHES[a.setting as keyof typeof SWITCHES]} is ${a.on ? 'on' : 'off'}`),
  },
  {
    id: 'settings.accent', title: 'Change the accent color', icon: SunMoon, risk: 'change', params: { color: choice('Which color', names(ACCENTS)) },
    offers: () => Object.entries(ACCENTS).filter(([id]) => id !== useSettings.getState().accent).map(([color, { name }]) => ({ title: `Accent color: ${name}`, args: { color }, keywords: 'theme' })),
    say: (a) => `Change the accent color to ${ACCENTS[a.color as keyof typeof ACCENTS].name.toLowerCase()}`,
    run: (a) => settle({ accent: a.color as Settings['accent'] }, `The accent color is ${ACCENTS[a.color as keyof typeof ACCENTS].name.toLowerCase()}`),
  },
  {
    id: 'settings.wallpaper', title: 'Change the wallpaper', icon: Image, risk: 'change', params: { wallpaper: choice('Which wallpaper', names(WALLPAPERS)) },
    offers: () => Object.entries(WALLPAPERS).filter(([id]) => id !== useSettings.getState().wallpaper).map(([wallpaper, { name }]) => ({ title: `Wallpaper: ${name}`, args: { wallpaper }, keywords: 'background theme' })),
    say: (a) => `Change the wallpaper to ${WALLPAPERS[a.wallpaper as keyof typeof WALLPAPERS].name}`,
    run: (a) => settle({ wallpaper: String(a.wallpaper) }, `The wallpaper is ${WALLPAPERS[a.wallpaper as keyof typeof WALLPAPERS].name}`),
  },
  {
    id: 'settings.dock', title: 'Move the dock', icon: PanelLeft, risk: 'change', params: { position: choice('Which side', { left: 'Left', bottom: 'Bottom' }) },
    offers: () => (useSettings.getState().dockPosition === 'left' ? [{ title: 'Move the dock to the bottom', args: { position: 'bottom' } }] : [{ title: 'Move the dock to the left', args: { position: 'left' } }]),
    say: (a) => `Move the dock to the ${a.position}`,
    run: (a) => settle({ dockPosition: a.position as Settings['dockPosition'] }, `The dock is at the ${a.position}`),
  },

  {
    id: 'timer.start', title: 'Start a timer', icon: Clock, risk: 'change', keywords: 'countdown alarm remind minutes',
    params: { minutes: { type: 'number', min: 0.05, max: 1440, about: 'How long' }, label: { type: 'text', about: 'What for', max: 80, optional: true } },
    offers: () => [5, 10, 25].map((minutes) => ({ title: `Start a ${minutes} minute timer`, args: { minutes } })),
    say: (a) => (a.label ? `Remind you in ${formatSpan(Number(a.minutes) * 60_000)}: ${a.label}` : `Start a timer for ${formatSpan(Number(a.minutes) * 60_000)}`),
    run: (a) => {
      const length = Number(a.minutes) * 60_000;
      const { id } = startTimer(length, String(a.label ?? 'Timer'));
      return { text: `${a.label ? 'Reminder' : 'Timer'} set for ${formatSpan(length)}`, undo: timerStep(id) };
    },
  },
  {
    id: 'focus.start', title: 'Start a focus session', icon: Moon, risk: 'change', keywords: 'concentrate quiet pomodoro work',
    params: { minutes: { type: 'number', min: 1, max: 480, about: 'How long. 25 minutes otherwise', optional: true } },
    say: (a) => `Focus for ${formatSpan(Number(a.minutes ?? 25) * 60_000)}, holding back notifications`,
    run: (a) => {
      const [length, before] = [Number(a.minutes ?? 25) * 60_000, focusTimer()];
      const { id } = startTimer(length, 'Focus', true);
      return { text: `Focusing for ${formatSpan(length)}. Notifications are held back until then`, undo: timerStep(id, before) };
    },
  },
  {
    id: 'focus.stop', title: 'End the focus session', icon: Moon, risk: 'change', keywords: 'stop cancel', available: () => focusTimer() !== undefined,
    run: () => {
      const timer = focusTimer();
      if (!timer) throw new Error('There is no focus session');
      cancelTimer(timer.id);
      const again: Step = async () => { resumeTimer(timer); return timerStep(timer.id); };
      return { text: 'The focus session is over', undo: again };
    },
  },

  {
    id: 'routine.run', title: 'Run a routine', icon: Play, risk: 'change', params: { routine: routineChoices() }, keywords: 'scene layout',
    offers: () => useRoutines.getState().routines.map((r) => ({ title: `Run “${r.name}”`, args: { routine: r.id } })),
    say: (a) => `Run “${useRoutines.getState().routines.find((r) => r.id === a.routine)?.name}”`,
    run: (a, by) => runRoutine(useRoutines.getState().routines.find((r) => r.id === a.routine)!, by),
  },
  {
    id: 'routine.save', title: 'Save this desktop as a routine', icon: Save, risk: 'change', keywords: 'layout scene session windows remember', available: hasWindow,
    params: { name: { type: 'text', about: 'What to call it', max: 60, optional: true } }, say: (a) => `Save these windows as ${a.name ? `“${a.name}”` : 'a routine'}`,
    run: async (a) => {
      const desk = captureDesktop();
      if (!desk.windows.length) throw new Error('There are no windows here to save');
      let name = String(a.name ?? '');
      if (!name && await ask(SHELL_SCOPE, { title: 'Save this desktop', body: 'Running it later opens these windows again, in the same places.', confirm: 'Save', input: { label: 'Name', value: 'My desktop' }, submit: (v) => { name = v; } }) !== 'confirm') throw new Declined('Nothing was saved');
      const made = addRoutine({ name, ...desk, steps: [] });
      return { text: `Saved “${made.name}”. Find it by name in search`, undo: made.undo };
    },
  },

  {
    id: 'undo', title: 'Undo', icon: Undo2, risk: 'change', keywords: 'take back revert', available: () => useUndo.getState().past.length > 0,
    offers: () => [{ title: `Undo: ${useUndo.getState().past.at(-1)?.label}`, args: {} }],
    run: async () => { const label = await undo(); if (!label) throw new Error('There is nothing to undo'); return { text: `Undid: ${label}` }; },
  },
  {
    id: 'redo', title: 'Redo', icon: RotateCw, risk: 'change', keywords: 'again', available: () => useUndo.getState().future.length > 0,
    offers: () => [{ title: `Redo: ${useUndo.getState().future.at(-1)?.label}`, args: {} }],
    run: async () => { const label = await redo(); if (!label) throw new Error('There is nothing to redo'); return { text: `Did again: ${label}` }; },
  },
  { id: 'system.fullscreen', title: 'Toggle full screen', icon: Expand, risk: 'view', keywords: 'browser', available: canFullscreen, run: () => toggleFullscreen() },
  { id: 'system.suspend', title: 'Suspend', icon: Moon, risk: 'view', keywords: 'sleep rest screen', run: () => shell.set({ suspended: true, overview: 'closed' }) },
  { id: 'system.restart', title: 'Restart NexoOS', icon: RotateCw, risk: 'change', keywords: 'reload refresh', run: async () => { if (!await restartSafely()) throw new Declined('NexoOS is still running'); } },
  { id: 'system.guide', title: 'Set up and learn NexoOS', icon: FileText, risk: 'view', keywords: 'help tour tips shortcuts onboarding', run: () => { launch('guide'); } },
];

// Extra words people search for. None of them starts like the name of a standard folder.
const PANE_WORDS: Record<string, string> = {
  appearance: 'wallpaper accent color theme background', desktop: 'icons clock startup', dock: 'position size', accessibility: 'text size motion zoom', keyboard: 'shortcuts keys',
  storage: 'backup restore erase history disk', about: 'version',
};
const SWITCH_WORDS: Record<string, string> = { nightLight: 'warm blue evening dark', doNotDisturb: 'dnd quiet mute notifications', reduceMotion: 'animations', dockAutohide: 'auto-hide', clock24h: 'time', fileHistory: 'versions' };

const byId = new Map(ACTIONS.map((a) => [a.id, a]));
export const getAction = (id: string): Action | undefined => byId.get(id);

// ── Running them ─────────────────────────────────────────────────────────────

/**
 * Check values against what an action accepts. Everything that starts an action goes through here,
 * so a routine from storage or a plan from an assistant can only ask for what exists, in range.
 */
export function checkArgs(action: Action, raw: unknown = {}): Values {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${action.id} needs named values`);
  const given = raw as Record<string, unknown>;
  const params = action.params ?? {};
  for (const key of Object.keys(given)) if (!Object.hasOwn(params, key)) throw new Error(`${action.id} has no “${key}”`);
  const out: Values = {};
  for (const [key, param] of Object.entries(params)) {
    const value = given[key];
    if (value === undefined) {
      if (!param.optional) throw new Error(`${action.id} needs “${key}”`);
      continue;
    }
    const fail = (what: string) => { throw new Error(`“${key}” must be ${what}`); };
    if (param.type === 'number') {
      if (typeof value !== 'number' || !(value >= param.min && value <= param.max) || (param.whole && !Number.isInteger(value))) fail(`a ${param.whole ? 'whole ' : ''}number from ${param.min} to ${param.max}`);
    } else if (param.type === 'boolean') {
      if (typeof value !== 'boolean') fail('true or false');
    } else if (typeof value !== 'string' || !value.trim()) fail('some text');
    else if (param.type === 'text' && value.length > (param.max ?? 200)) fail(`at most ${param.max ?? 200} characters`);
    else if (param.type === 'path' && normalize(value) !== value) fail('a full path, such as /home/nexo/Documents');
    else if (param.type === 'choice' && !param.choices().some((c) => c.value === value)) fail(`one of: ${param.choices().map((c) => c.value).join(', ') || 'nothing yet'}`);
    out[key] = value as Value;
  }
  return out;
}

/**
 * What an action is about to do, for the person who has to agree. Characters that turn text around
 * are left out: they could make one file look like another.
 */
const words = (action: Action, args: Values) => (action.say?.(args) ?? action.title).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
export function describe(id: string, args?: Record<string, Value>): string {
  const action = byId.get(id);
  if (!action) return id;
  try { return words(action, checkArgs(action, args)); } catch { return action.title; }
}

/** `declined` is a no from the person at the screen, which is not a fault to report to them. */
export interface Result { ok: boolean; text: string; declined?: boolean }
class Declined extends Error {}

/** Run one action. Never throws: the result says what happened, and the activity log keeps it. */
export async function perform(id: string, raw: unknown, source: Source): Promise<Result> {
  const action = byId.get(id);
  let result: Result;
  let text = id;
  try {
    if (!action) throw new Error(`NexoOS has no action called “${id}”`);
    const args = checkArgs(action, raw);
    text = words(action, args);
    if (action.risk === 'danger' && await ask(SHELL_SCOPE, { title: `${action.title}?`, body: `${text}. This cannot be undone.`, confirm: action.title, tone: 'danger' }) !== 'confirm') {
      throw new Declined('You decided against it.');
    }
    const outcome = (await action.run(args, source)) ?? {};
    if (outcome.undo) record(text, outcome.undo, 'system');
    result = { ok: true, text: outcome.text ?? text };
  } catch (error) {
    if (error instanceof Declined) return { ok: false, text: error.message, declined: true };
    result = { ok: false, text: error instanceof FsError ? error.reason : errorText(error) };
  }
  // Looking around is not worth a record. Anything that failed is.
  if (!result.ok || action?.risk !== 'view') logActivity({ source, action: id, text: result.ok ? text : `${text}: ${result.text}`, ok: result.ok });
  return result;
}

/** Run an action the user picked themselves, and tell them how it went. */
export async function performAloud(id: string, args: unknown, source: Source): Promise<void> {
  const undoable = useUndo.getState().past;
  const { ok, text, declined } = await perform(id, args, source);
  if (!ok) {
    if (!declined) notify({ title: 'That did not work', body: text, tone: 'error' });
  } else if (byId.get(id)?.risk !== 'view') {
    const changed = useUndo.getState().past !== undoable && id !== 'undo' && id !== 'redo';
    flash(text, changed ? { label: 'Undo', run: () => void performAloud('undo', {}, 'desktop') } : undefined);
  }
}
/** What a saved button does, such as one in a notification. */
export const performRef = ([id, args]: ActionRef): Promise<void> => performAloud(id, args, 'desktop');

/** The actions as data: names, meanings and JSON schemas, for a terminal or for a model to choose from. */
export const actionCatalog = () => ACTIONS.map(({ id, title, risk, params = {} }) => ({
  name: id, description: title, risk,
  input_schema: {
    type: 'object', additionalProperties: false, required: Object.keys(params).filter((k) => !params[k]!.optional),
    properties: Object.fromEntries(Object.entries(params).map(([key, p]) => [key, {
      description: p.about, type: p.type === 'number' ? (p.whole ? 'integer' : 'number') : p.type === 'boolean' ? 'boolean' : 'string',
      ...(p.type === 'number' && { minimum: p.min, maximum: p.max }), ...(p.type === 'text' && p.max && { maxLength: p.max }),
      ...(p.type === 'choice' && { enum: p.choices().map((c) => c.value) }),
    }])),
  },
}));
