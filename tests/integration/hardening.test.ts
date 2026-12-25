// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME, TRASH } from '@/fs/path';
import { IndexedDbDriver } from '@/fs/idb-driver';
import { MemoryDriver } from '@/fs/memory-driver';
import { VirtualFileSystem } from '@/fs/vfs';
import { localPlanner, type World } from '@/apps/nexo-ai/planner';
import { describe as say, perform, runRoutine } from '@/shell/actions';
import { usableHeight } from '@/shell/Shell';
import { exportHome, parseBackup } from '@/system/backup';
import { create, importFiles, moveToTrash, transfer } from '@/system/file-actions';
import { mountFilesystem, vfs } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { clearNotifications, copyText, notify, useNotifications } from '@/system/notifications';
import { addRoutine, saveRoutines, useRoutines } from '@/system/routines';
import { isSaved } from '@/system/session';
import { DEFAULT_SETTINGS, startSettings, updateSettings, useSettings } from '@/system/settings';
import { useTimers } from '@/system/timers';
import { redo, undo, useUndo } from '@/system/undo';
import { initialWm } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';

/** Faults found in the review of 0.1.0's action system and storage. Each of these failed before it was fixed. */

const windows = () => Object.values(useWm.getState().windows).filter((w) => !w.closing);
const undoLast = () => perform('undo', {}, 'desktop');
beforeAll(async () => { await mountFilesystem(); });
beforeEach(() => {
  localStorage.clear();
  useWm.setState(initialWm, true);
  useUndo.setState({ past: [], future: [] });
  useNotifications.setState({ items: [], toasts: [] });
  saveRoutines([]);
  updateSettings(DEFAULT_SETTINGS);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('actions say what happened', () => {
  it('refuses a workspace that is not a whole number', async () => {
    const id = launch('files')!;
    for (const action of ['workspace.go', 'window.send']) expect(await perform(action, { number: 1.5 }, 'terminal'), action).toMatchObject({ ok: false });
    expect(useWm.getState().workspace).toBe(0);
    expect(useWm.getState().windows[id]!.workspace).toBe(0);
  });
  it('does not report a window as closed when its app kept it open', async () => {
    const id = launch('editor')!;
    launch('files');
    wmActions.setGuard(id, () => false);
    expect(await perform('window.close', { app: 'editor' }, 'routine')).toMatchObject({ ok: false });
    expect((await perform('window.closeAll', {}, 'routine')).text).toMatch(/1 .*open/);
    wmActions.focus(id);
    expect(await perform('window.close', {}, 'routine')).toMatchObject({ ok: false });
    expect(windows()).toHaveLength(1);
    wmActions.setGuard(id, null);
  });
  it('does not report a missing file as opened', async () => {
    expect(await perform('file.open', { path: `${HOME}/not-there.txt` }, 'assistant')).toMatchObject({ ok: false });
  });
  it('gives the reason a file action failed, once', async () => {
    const dir = `${HOME}/Loop`;
    await vfs().mkdir(`${dir}/inner`, { recursive: true });
    const { ok, text } = await perform('file.move', { path: dir, folder: `${dir}/inner` }, 'assistant');
    expect(ok).toBe(false);
    expect(text).toMatch(/inside itself/);
    expect(useNotifications.getState().items).toEqual([]); // whoever asked reports it
  });
});

it('a question cannot be made to show another file name than the one it is about', () => {
  expect(say('file.trash', { path: `${HOME}/\u202Egpj.elif` })).toBe('Move “gpj.elif” to the trash');
});

describe('undo puts back what it changed, and only that', () => {
  it('leaves windows alone that the action did not touch', async () => {
    const [a, b] = [launch('files')!, launch('notes')!];
    await perform('window.tile', { app: 'files', zone: 'left' }, 'search');
    wmActions.move(b, { ...useWm.getState().windows[b]!.rect, x: 333, y: 77 });
    await undoLast();
    expect(useWm.getState().windows[a]!.snap).toBeNull();
    expect(useWm.getState().windows[b]!.rect).toMatchObject({ x: 333, y: 77 });
  });
  it('brings back a routine that another took the name of', async () => {
    addRoutine({ name: 'Work', windows: [], steps: [['window.tileAll']] });
    launch('files');
    await perform('routine.save', { name: 'work' }, 'terminal');
    expect(useRoutines.getState().routines[0]!.steps).toEqual([]);
    await undoLast();
    expect(useRoutines.getState().routines).toMatchObject([{ name: 'Work', steps: [['window.tileAll']] }]);
  });
  it('ends a focus session, and removes a routine, that it takes back', async () => {
    await perform('focus.start', {}, 'search');
    expect(useSettings.getState().doNotDisturb).toBe(true);
    await undoLast();
    expect(useSettings.getState().doNotDisturb).toBe(false);
    expect(useTimers.getState().timers).toEqual([]);
    launch('files');
    await perform('routine.save', { name: 'New' }, 'search');
    await undoLast();
    expect(useRoutines.getState().routines).toEqual([]);
  });
  it('does not offer redo for something older than the newest change', async () => {
    await create(HOME, 'first.txt', 'file');
    const taking = undo();
    await create(HOME, 'second.txt', 'file');
    await taking;
    expect(useUndo.getState().future).toEqual([]);
    expect(await redo()).toBeNull();
  });
  it('says when some of the items could not be put back', async () => {
    await vfs().mkdir(`${HOME}/Batch`);
    for (const n of ['a', 'b', 'c']) await vfs().writeText(`${HOME}/${n}.batch`, n);
    await transfer(['a', 'b', 'c'].map((n) => `${HOME}/${n}.batch`), `${HOME}/Batch`, 'move');
    await vfs().remove(`${HOME}/Batch/b.batch`);
    expect(await undo()).toMatch(/1 .*(left|skipped|not)/i);
    expect(await vfs().exists(`${HOME}/a.batch`)).toBe(true);
  });
  it('can be tried again after a storage fault', async () => {
    const path = await create(HOME, 'retry.txt', 'file');
    const real = vfs().driver.transaction.bind(vfs().driver);
    const broken = vi.spyOn(vfs().driver, 'transaction').mockImplementation((mode, run) => (mode === 'readwrite' ? Promise.reject(new Error('disk hiccup')) : real(mode, run)));
    await expect(undo()).rejects.toThrow();
    broken.mockRestore();
    expect(await undo()).toMatch(/retry/);
    expect(await vfs().exists(path)).toBe(false);
  });
});

describe('routines', () => {
  it('cannot multiply by running each other', async () => {
    const runs = vi.spyOn(wmActions, 'switchWorkspace');
    const leaf = addRoutine({ name: 'leaf', windows: [], steps: Array.from({ length: 20 }, () => ['workspace.go', { number: 1 }]) });
    const middle = addRoutine({ name: 'middle', windows: [], steps: Array.from({ length: 20 }, () => ['routine.run', { routine: leaf.id }]) });
    const top = addRoutine({ name: 'top', windows: [], steps: Array.from({ length: 20 }, () => ['routine.run', { routine: middle.id }]) });
    await expect(runRoutine(top)).rejects.toThrow(/steps/);
    expect(runs.mock.calls.length).toBeLessThanOrEqual(200);
    await expect(runRoutine(leaf)).resolves.toBeTruthy(); // and the next one starts afresh
  });
  it('and saved sessions, cannot open a window the desktop could not', () => {
    const good = { appId: 'files', args: {}, rect: { x: 0, y: 0, width: 400, height: 300 }, snap: null, minimized: false, workspace: 0, onTop: false };
    expect(isSaved(good)).toBe(true);
    for (const bad of [{ workspace: 0.5 }, { workspace: -1 }, { workspace: 99 }, { snap: 'evil' }, { snap: '__proto__' }, { minimized: 'yes' }, { args: { path: { a: 1 } } }, { args: 'x' }, { rect: { x: 0, y: 0, width: -5, height: 10 } }]) {
      expect(isSaved({ ...good, ...bad }), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('Nexo AI', () => {
  const world: World = { now: new Date(), apps: [], routines: [], usage: async () => '', find: async (name) => (name.startsWith('cost') ? ['a', 'b'].map((d) => ({ path: `${HOME}/${d}/cost$&$1.txt`, name: 'cost$&$1.txt', kind: 'file' as const })) : []) };
  it('is not confused by words that mean something to JavaScript', async () => {
    for (const word of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) expect(await localPlanner.plan(`open ${word}`, world), word).toMatchObject({ kind: 'unclear', text: expect.stringContaining('could not find') as string });
  });
  it('offers the exact path when a file name looks like a pattern', async () => {
    const reply = await localPlanner.plan('delete cost', world);
    expect(reply).toMatchObject({ kind: 'choose', options: [{ request: `delete "${HOME}/a/cost$&$1.txt"` }, { request: `delete "${HOME}/b/cost$&$1.txt"` }] });
  });
});

describe('files that make way for others can be brought back', () => {
  const fresh = async () => {
    const fs = new VirtualFileSystem(new MemoryDriver());
    await fs.init([{ path: `${HOME}/Documents`, data: null }, { path: TRASH, data: null }]);
    fs.history = true;
    return fs;
  };
  const text = async (fs: VirtualFileSystem, path: string) => Promise.all((await fs.versions(path)).map(async (v) => new TextDecoder().decode(await fs.readVersion(path, v.id))));
  it('after cp and mv over a file, with its earlier versions', async () => {
    for (const how of ['copy', 'move'] as const) {
      const fs = await fresh();
      await fs.writeText(`${HOME}/old.txt`, 'a much longer first draft');
      await fs.writeText(`${HOME}/old.txt`, 'precious');
      await fs.writeText(`${HOME}/new.txt`, 'new');
      const before = (await fs.usage()).used;
      await fs[how](`${HOME}/new.txt`, `${HOME}/old.txt`, { overwrite: true });
      expect(await fs.readText(`${HOME}/old.txt`)).toBe('new');
      expect((await text(fs, `${HOME}/old.txt`)).sort(), how).toEqual(['a much longer first draft', 'precious']);
      expect((await fs.usage()).used).toBe(before + (how === 'copy' ? 3 : 0));
      await fs.clearHistory();
      expect((await fs.usage()).used).toBe(how === 'copy' ? 6 : 3); // the count did not drift
    }
  });
  it('after being renamed in the trash, or moved into it by hand', async () => {
    const fs = await fresh();
    await fs.writeText(`${HOME}/a.txt`, 'a');
    await fs.writeText(`${HOME}/b.txt`, 'b');
    await fs.move(await fs.trash(`${HOME}/a.txt`), `${TRASH}/renamed.txt`);
    await fs.move(`${HOME}/b.txt`, `${TRASH}/b.txt`);
    expect(await fs.restore(`${TRASH}/renamed.txt`)).toBe(`${HOME}/a.txt`);
    expect(await fs.restore(`${TRASH}/b.txt`)).toBe(`${HOME}/b.txt`);
  });
  it('and a swap in another tab never sends the wrong file to the trash', async () => {
    const path = `${HOME}/swap.txt`;
    await vfs().writeText(path, 'mine');
    const real = vfs().stat.bind(vfs());
    vi.spyOn(vfs(), 'stat').mockImplementationOnce(async (p) => {
      const mine = await real(p);
      await vfs().move(path, `${HOME}/elsewhere.txt`);
      await vfs().writeText(path, 'someone else’s');
      return mine;
    });
    await moveToTrash([path]);
    expect(await vfs().readText(path)).toBe('someone else’s');
    await vfs().remove(path);
    await vfs().remove(`${HOME}/elsewhere.txt`);
  });
});

describe('storage', () => {
  it('comes back when the browser drops the connection', async () => {
    const driver = await IndexedDbDriver.open('drops');
    const fs = new VirtualFileSystem(driver);
    await fs.init([{ path: `${HOME}/a.txt`, data: new Uint8Array([97]) }]);
    driver.close(); // what Safari does to a page that slept
    expect(await fs.readText(`${HOME}/a.txt`)).toBe('a');
    await fs.writeText(`${HOME}/b.txt`, 'b');
    expect(await fs.readText(`${HOME}/b.txt`)).toBe('b');
    fs.dispose();
    driver.close();
  });
  it('is read in one go for a backup, so files changing meanwhile cannot spoil it', async () => {
    await vfs().writeText(`${HOME}/going.txt`, 'here');
    const real = vfs().driver.transaction.bind(vfs().driver);
    let calls = 0;
    vi.spyOn(vfs().driver, 'transaction').mockImplementation(async (mode, run) => { if (++calls === 2) await real('readwrite', async (tx) => { const home = (await tx.child((await tx.child('root', 'home'))!.id, 'nexo'))!; const f = await tx.child(home.id, 'going.txt'); if (f) { await tx.delete(f.id); await tx.deleteContent(f.id); } }); return real(mode, run); });
    const paths = parseBackup(new TextDecoder().decode(await exportHome(vfs())), 1e9).map((e) => e.path);
    expect(paths).toContain(`${HOME}/going.txt`);
  });
  it('turns away a file that is too large without reading it', async () => {
    const read = vi.fn(async () => new ArrayBuffer(0));
    await importFiles([{ name: 'huge.iso', size: 5e9, arrayBuffer: read } as unknown as File], HOME);
    expect(read).not.toHaveBeenCalled();
    expect(useNotifications.getState().items[0]).toMatchObject({ tone: 'error' });
  });
});

describe('two tabs', () => {
  it('a notice added as another tab saves its own list is not lost, yet clearing the list there works', () => {
    const fromElsewhere = (list: object[]) => {
      localStorage.setItem('nexo.notifications', JSON.stringify(list));
      dispatchEvent(new StorageEvent('storage', { key: 'nexo.notifications' }));
    };
    const titles = () => useNotifications.getState().items.map((n) => n.title);
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['Date'] });
    clearNotifications();
    const run = vi.fn();
    notify({ title: 'Mine', action: { label: 'Go', run } });
    // Written before the other tab had heard of it.
    fromElsewhere([{ id: 5, title: 'Theirs', at: Date.now(), tone: 'info' }]);
    expect(titles()).toEqual(['Mine', 'Theirs']);
    expect(useNotifications.getState().toasts).toHaveLength(1);
    expect(useNotifications.getState().items[0]!.action!.run).toBe(run);
    vi.setSystemTime(Date.now() + 10_000);
    fromElsewhere([]);
    expect(titles()).toEqual([]);
    vi.useRealTimers();
  });

  /** A second copy of the modules is a second tab: its own memory, the same localStorage. */
  async function secondTab() {
    vi.resetModules();
    const [routines, notifications, activity, timers, settings] = await Promise.all([import('@/system/routines'), import('@/system/notifications'), import('@/system/activity'), import('@/system/timers'), import('@/system/settings')]);
    return { ...routines, ...notifications, ...activity, ...timers, ...settings };
  }
  it('keep what the other one saved', async () => {
    const [a, b] = [await secondTab(), await secondTab()];
    a.addRoutine({ name: 'From A', windows: [], steps: [] });
    b.addRoutine({ name: 'From B', windows: [], steps: [] });
    expect(a.parseRoutines(localStorage.getItem('nexo.routines')).map((r) => r.name).sort()).toEqual(['From A', 'From B']);
    a.notify({ title: 'From A' });
    b.notify({ title: 'From B' });
    expect(a.parseNotifications(localStorage.getItem('nexo.notifications')).map((n) => n.title)).toEqual(['From B', 'From A']);
    a.logActivity({ source: 'search', action: 'x', text: 'A', ok: true });
    b.logActivity({ source: 'search', action: 'x', text: 'B', ok: true });
    expect(a.parseActivity(localStorage.getItem('nexo.activity')).map((n) => n.text)).toEqual(['B', 'A']);
    a.startTimer(60_000, 'A');
    b.startTimer(90_000, 'B');
    expect(a.parseTimers(localStorage.getItem('nexo.timers')).map((t) => t.label)).toEqual(['A', 'B']);
  });
  it('ring a timer once between them', async () => {
    const held = new Set<string>();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { locks: { request: async (name: string, _options: object, work: (lock: object | null) => unknown) => {
      if (held.has(name)) return work(null);
      held.add(name);
      try { return await work({}); } finally { held.delete(name); }
    } } }));
    vi.useFakeTimers();
    try {
      const [a, b] = [await secondTab(), await secondTab()];
      a.startTimer(5000, 'Tea');
      b.useTimers.setState({ timers: a.useTimers.getState().timers }); // the storage event
      const stops = [a.startTimers(), b.startTimers()];
      await vi.advanceTimersByTimeAsync(10_000);
      const rang = [a, b].flatMap((tab) => tab.useNotifications.getState().toasts);
      expect(rang).toHaveLength(1);
      expect([a, b].map((tab) => tab.useTimers.getState().timers.length)).toEqual([0, 0]);
      stops.forEach((stop) => stop());
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
  it('do not answer each other’s settings, which two versions of NexoOS would do forever', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const stop = startSettings();
    const set = vi.spyOn(Storage.prototype, 'setItem');
    dispatchEvent(new StorageEvent('storage', { key: 'nexo.settings', newValue: JSON.stringify({ nightLight: true }) }));
    expect(useSettings.getState().nightLight).toBe(true);
    expect(set).not.toHaveBeenCalled();
    stop();
    vi.unstubAllGlobals();
  });
});

describe('phones and refusals', () => {
  it('a keyboard laid over the page takes its height away, but zooming and scroll bars do not', () => {
    const seen = (height: number, scale = 1) => ({ height, scale }) as VisualViewport;
    expect(usableHeight(800, seen(460.4))).toBe(460);
    expect(usableHeight(800, seen(785))).toBe(800);
    expect(usableHeight(800, seen(400, 2))).toBe(800);
    expect(usableHeight(800, null)).toBe(800);
  });

  it('says so when the browser refuses the clipboard, or has none', async () => {
    useNotifications.setState({ items: [], toasts: [], unread: false });
    expect(await copyText('4')).toBe(false); // jsdom has no clipboard
    expect(useNotifications.getState().items.map((n) => n.title)).toEqual(['Nothing was copied']);
  });
});
