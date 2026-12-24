// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DragEvent } from 'react';
import { exportHome, importHome } from '@/system/backup';
import { hasDraggedPaths, readDraggedPaths, startPathDrag } from '@/system/drag';
import { transfer } from '@/system/file-actions';
import { mountFilesystem, vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { useNotifications } from '@/system/notifications';
import { restoreSession, startSessionSaver } from '@/system/session';
import { IndexedDbDriver } from '@/fs/idb-driver';
import { MemoryDriver } from '@/fs/memory-driver';
import { VirtualFileSystem } from '@/fs/vfs';
import { initialWm } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';

const windows = () => Object.values(useWm.getState().windows).filter((w) => !w.closing);
beforeAll(async () => { expect(await mountFilesystem()).toEqual({ firstRun: true, persistent: true }); });
beforeEach(() => {
  useWm.setState(initialWm, true);
  useNotifications.setState({ items: [], toasts: [] });
});

describe('apps, windows and files together', () => {
  it('opens each kind of path in the right app', async () => {
    await vfs().writeText('/home/nexo/page.html', '<p>');
    await vfs().writeText('/home/nexo/data.bin', '');
    await openPath('/home/nexo/Desktop/Welcome.md');
    await openPath('/home/nexo/Documents');
    await openPath('/home/nexo/page.html');
    expect(windows().map((w) => [w.appId, w.args.path])).toEqual([['editor', '/home/nexo/Desktop/Welcome.md'], ['files', '/home/nexo/Documents'], ['browser', '/home/nexo/page.html']]);
    await openPath('/home/nexo/data.bin');
    await openPath('/home/nexo/missing');
    expect(windows()).toHaveLength(3);
    expect(useNotifications.getState().items.map((n) => n.tone)).toEqual(['error', 'error']);
  });
  it('reuses singletons and already-open documents', () => {
    const a = launch('settings');
    launch('terminal');
    expect(launch('settings', { pane: 'dock' })).toBe(a);
    expect(useWm.getState().focusedId).toBe(a);
    expect(useWm.getState().windows[a!]!.args.pane).toBe('dock');
    expect(launch('editor', { path: '/a' })).toBe(launch('editor', { path: '/a' }));
    expect(launch('editor')).not.toBe(launch('editor'));
    expect(launch('nope')).toBeNull();
  });
  it('lets a window refuse to close, and asks only once', async () => {
    const id = launch('editor')!;
    let answer = (_ok: boolean) => {};
    const guard = vi.fn(() => new Promise<boolean>((r) => { answer = r; }));
    wmActions.setGuard(id, guard);
    const first = wmActions.close(id);
    expect(await wmActions.close(id)).toBe(false);
    answer(false);
    expect(await first).toBe(false);
    expect(windows()).toHaveLength(1);
    expect(guard).toHaveBeenCalledTimes(1);
    wmActions.setGuard(id, null);
    expect(await wmActions.close(id)).toBe(true);
  });
  it('saves the session and brings it back, ignoring junk', () => {
    const stop = startSessionSaver();
    const id = launch('files', { path: '/home' })!;
    wmActions.snap(id, 'left');
    wmActions.sendToWorkspace(launch('terminal')!, 1);
    dispatchEvent(new Event('pagehide'));
    stop();
    const saved = JSON.parse(localStorage.getItem('nexo.session')!);
    saved.windows.push(null, { appId: 'files' }, { ...saved.windows[0], appId: 'uninstalled' });
    localStorage.setItem('nexo.session', JSON.stringify(saved));
    useWm.setState(initialWm, true);
    restoreSession();
    expect(windows().map((w) => [w.appId, w.snap, w.workspace])).toEqual([['files', 'left', 0], ['terminal', null, 1]]);
    localStorage.setItem('nexo.session', '{bad');
    expect(restoreSession()).toBe(0);
  });
  it('never overwrites on paste, and refuses a folder into itself', async () => {
    await vfs().mkdir('/home/nexo/t/in', { recursive: true });
    await vfs().writeText('/home/nexo/t/a.txt', 'one');
    await vfs().writeText('/home/nexo/t/in/a.txt', 'two');
    await transfer(['/home/nexo/t/a.txt'], '/home/nexo/t/in', 'copy');
    expect(await vfs().readText('/home/nexo/t/in/a.txt')).toBe('two');
    expect(await vfs().readText('/home/nexo/t/in/a (2).txt')).toBe('one');
    await transfer(['/home/nexo/t'], '/home/nexo/t/in', 'move');
    expect(useNotifications.getState().items[0]!.body).toContain('inside itself');
  });
});

describe('backup', () => {
  it('round-trips binary data and never destroys what is already there', async () => {
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
    await vfs().writeBytes('/home/nexo/Pictures/raw.png', bytes);
    const text = new TextDecoder().decode(await exportHome(vfs()));
    const fresh = new VirtualFileSystem(new MemoryDriver());
    await fresh.init();
    await fresh.mkdir('/home/nexo/Desktop', { recursive: true });
    await fresh.writeText('/home/nexo/Desktop/Welcome.md', 'mine');
    const first = await importHome(fresh, text);
    expect(first.renamed).toBe(1);
    expect(await fresh.readBytes('/home/nexo/Pictures/raw.png')).toEqual(bytes);
    expect(await fresh.readText('/home/nexo/Desktop/Welcome.md')).toBe('mine');
  });

  /** A disk with one file on it, and a way to see everything it holds. */
  const disk = async (capacity?: number) => {
    const fs = new VirtualFileSystem(new MemoryDriver(), capacity);
    await fs.init();
    await fs.mkdir('/home/nexo', { recursive: true });
    await fs.writeText('/home/nexo/mine.txt', 'mine');
    const everything = async () => { const out: string[] = []; const walk = async (dir: string) => { for (const e of await fs.list(dir)) { out.push(`${e.path} ${e.size}`); if (e.kind === 'directory') await walk(e.path); } }; await walk('/'); return out; };
    return { fs, everything };
  };
  const pack = (entries: unknown) => JSON.stringify({ format: 'nexo-os-backup', version: 1, entries });
  const ok = { path: 'ok.txt', kind: 'file', data: btoa('fine') };

  it.each([
    ['an empty path', { path: '', kind: 'file', data: '' }], ['an empty folder path', { path: '', kind: 'directory' }],
    ['a parent path', { path: '../../etc/passwd', kind: 'file', data: '' }], ['a bare parent', { path: '..', kind: 'directory' }],
    ['an absolute path', { path: '/etc/x', kind: 'file', data: '' }], ['a hidden parent', { path: 'a/../../b', kind: 'file', data: '' }],
    ['a dot segment', { path: 'a/./b', kind: 'file', data: '' }], ['a double slash', { path: 'a//b', kind: 'file', data: '' }],
    ['a trailing slash', { path: 'a/', kind: 'directory' }], ['a blank name', { path: 'a/ /b', kind: 'file', data: '' }],
    ['a control character', { path: 'a\u0000b', kind: 'file', data: '' }], ['a name that is too long', { path: 'x'.repeat(300), kind: 'file', data: '' }],
    ['the trash', { path: '.trash', kind: 'directory' }], ['something in the trash', { path: '.trash/x', kind: 'file', data: '' }],
    ['no path', { kind: 'file', data: '' }], ['a numeric path', { path: 7, kind: 'file', data: '' }],
    ['null', null], ['a string', 'x'], ['an array', ['a']], ['a number', 5],
    ['an unknown kind', { path: 'a', kind: 'symlink', data: '' }], ['no kind', { path: 'a', data: '' }],
    ['no data', { path: 'a', kind: 'file' }], ['object data', { path: 'a', kind: 'file', data: {} }],
    ['bad base64 characters', { path: 'a', kind: 'file', data: '@@@@' }], ['cut-off base64', { path: 'a', kind: 'file', data: 'QUJ' }],
    ['misplaced padding', { path: 'a', kind: 'file', data: 'QQ==QQ==' }], ['spaces in base64', { path: 'a', kind: 'file', data: 'QUJD QUI=' }],
    ['a repeated file', { ...ok }], ['a folder where a file is', { path: 'ok.txt', kind: 'directory' }], ['a file inside a file', { path: 'ok.txt/in/deep', kind: 'file', data: '' }],
  ])('refuses a backup containing %s, and restores none of it', async (_name, bad) => {
    for (const entries of [[ok, bad], [bad, ok]]) {
      const { fs, everything } = await disk();
      const before = await everything();
      await expect(importHome(fs, pack(entries))).rejects.toThrow('nothing was restored');
      expect(await everything()).toEqual(before);
    }
  });
  it.each(['', 'null', '[]', '{}', '"x"', '{"format":"nexo-os-backup","version":2,"entries":[]}', '{"format":"nexo-os-backup","version":1,"entries":{}}'])('refuses %j as not a backup', async (text) => {
    await expect(importHome((await disk()).fs, text)).rejects.toThrow('not a NexoOS backup');
  });
  it('refuses a backup that does not fit, whether alone or with what is already here', async () => {
    const file = (path: string, n: number) => ({ path, kind: 'file', data: btoa('x'.repeat(n)) });
    for (const entries of [[file('a', 60), file('b', 60)], [file('a', 50), file('b', 48)]]) {
      const { fs, everything } = await disk(100);
      const before = await everything();
      await expect(importHome(fs, pack(entries))).rejects.toThrow(/larger than|No space/);
      expect(await everything()).toEqual(before);
      expect((await fs.usage()).used).toBe(4);
    }
    const { fs } = await disk(100);
    expect(await importHome(fs, pack([file('a', 50), file('b', 46)]))).toEqual({ added: 2, renamed: 0 });
  });
  it('undoes everything if storage fails part way, in memory and in IndexedDB', async () => {
    for (const driver of [new MemoryDriver(), await IndexedDbDriver.open('import-fault')]) {
      const fs = new VirtualFileSystem(driver);
      await fs.init();
      const original = driver.transaction.bind(driver);
      let writes = 0;
      driver.transaction = (mode, run) => original(mode, (tx) => run({ ...tx, writeContent: async (id, bytes) => { if (++writes === 3) throw new DOMException('full', 'QuotaExceededError'); await tx.writeContent(id, bytes); } }));
      const entries = ['a', 'b/c', 'd', 'e'].map((path) => ({ path, kind: 'file', data: btoa(path) }));
      await expect(importHome(fs, pack(entries))).rejects.toThrow('no storage left');
      expect(await fs.list('/')).toEqual([]);
      expect((await fs.usage()).used).toBe(0);
    }
  });
  it('restores the same backup twice without duplicating anything', async () => {
    const { fs, everything } = await disk();
    const text = pack([{ path: 'd', kind: 'directory' }, { path: 'd/é ünï.txt', kind: 'file', data: btoa('1') }, { path: 'empty', kind: 'file', data: '' }]);
    expect(await importHome(fs, text)).toEqual({ added: 2, renamed: 0 });
    const once = await everything();
    expect(await importHome(fs, text)).toEqual({ added: 0, renamed: 0 });
    expect(await everything()).toEqual(once);
  });
});

describe('erasing', () => {
  it('leaves a brand-new disk, and stops anything mounted earlier from writing', async () => {
    const [mine, stale] = [new VirtualFileSystem(await IndexedDbDriver.open('erase')), new VirtualFileSystem(await IndexedDbDriver.open('erase'))];
    await mine.init();
    await stale.init();
    await mine.writeText('/root.txt', 'x');
    await mine.mkdir('/custom/deep', { recursive: true });
    const reset = vi.fn();
    stale.onReset = reset;
    // Another connection is open throughout, which would block deleting the database.
    await mine.reset('second-life');
    for (const attempt of [() => stale.writeText('/old.txt', 'old'), () => stale.mkdir('/old'), () => stale.plant([{ path: '/old', data: null }]), () => mine.writeText('/late.txt', 'late')]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'ESTALE' });
    }
    expect(reset).toHaveBeenCalled();
    const fresh = new VirtualFileSystem(await IndexedDbDriver.open('erase'));
    expect(await fresh.init([{ path: '/seed', data: null }])).toBe(true);
    expect((await fresh.list('/')).map((e) => e.name)).toEqual(['seed']);
    expect((await fresh.usage()).used).toBe(0);
    await fresh.writeText('/new.txt', 'new');
    for (const fs of [mine, stale, fresh]) fs.dispose();
  });
  it('reports a failure without having erased anything', async () => {
    const driver = new MemoryDriver();
    const fs = new VirtualFileSystem(driver);
    await fs.init([{ path: '/keep', data: new Uint8Array(3) }]);
    const original = driver.transaction.bind(driver);
    driver.transaction = (mode, run) => original(mode, (tx) => run({ ...tx, setEpoch: async () => { throw new Error('disk trouble'); } }));
    await expect(fs.reset('x')).rejects.toThrow('disk trouble');
    driver.transaction = original;
    expect(await fs.exists('/keep')).toBe(true);
  });
  it('seeds once when two tabs start together', async () => {
    const tabs = await Promise.all([1, 2, 3].map(async () => new VirtualFileSystem(await IndexedDbDriver.open('race'))));
    const seed = [{ path: '/a/b', data: null }, { path: '/a/c.txt', data: new Uint8Array(1) }];
    expect((await Promise.all(tabs.map((t) => t.init(seed)))).filter(Boolean)).toHaveLength(1);
    expect((await tabs[0]!.list('/a')).map((e) => e.name)).toEqual(['b', 'c.txt']);
    for (const t of tabs) t.dispose();
  });
});

describe('messages from other tabs', () => {
  it('passes on real paths and survives anything else', async () => {
    const fs = new VirtualFileSystem(await IndexedDbDriver.open('messages'));
    const heard: string[][] = [];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fs.watch(() => { throw new Error('a broken window'); });
    fs.watch(({ paths }) => heard.push(paths));
    const reset = vi.fn();
    fs.onReset = reset;
    const channel = new BroadcastChannel('nexo-os-fs');
    for (const junk of [null, 5, 'x', {}, { paths: ['/a'] }, [], [null, 3, {}], ['relative', '/a/../b', '/a/', '//a'], ['/ok', 7, '/also/ok'], ['/last']]) channel.postMessage(junk);
    await expect.poll(() => heard.length).toBe(2);
    expect(heard).toEqual([['/ok', '/also/ok'], ['/last']]);
    expect(reset).not.toHaveBeenCalled();
    channel.postMessage('reset');
    await expect.poll(() => reset.mock.calls.length).toBe(1);
    channel.close();
    fs.dispose();
    vi.restoreAllMocks();
  });
});

describe('dragging files', () => {
  const event = (data: Record<string, string> = {}) => ({ dataTransfer: { get types() { return Object.keys(data); }, setData: (t: string, v: string) => { data[t] = v; }, getData: (t: string) => data[t] ?? '', effectAllowed: '' } }) as unknown as DragEvent;
  const TYPE = 'application/x-nexo-paths';

  it('carries paths from anywhere on the disk, once, without revealing them', () => {
    const data: Record<string, string> = {};
    const e = event(data);
    startPathDrag(e, ['/etc/os-release', '/tmp/a b.txt', '/home/nexo/x', '/', 'relative', '/a/../b']);
    expect(data[TYPE]).toMatch(/^[\da-f-]{36}$/);
    expect(hasDraggedPaths(e)).toBe(true);
    expect(readDraggedPaths(e)).toEqual(['/etc/os-release', '/tmp/a b.txt', '/home/nexo/x']);
    expect(readDraggedPaths(e)).toEqual([]);
  });
  it('ignores drags that did not start here, even during or after one that did', () => {
    const forged = () => event({ [TYPE]: JSON.stringify(['/home/nexo/Documents']) });
    expect(hasDraggedPaths(forged())).toBe(false);
    expect(readDraggedPaths(forged())).toEqual([]);
    const data: Record<string, string> = {};
    startPathDrag(event(data), ['/tmp/x']);
    expect(readDraggedPaths(forged())).toEqual([]);
    expect(readDraggedPaths(event({}))).toEqual([]);
    dispatchEvent(new Event('dragend'));
    expect(readDraggedPaths(event(data))).toEqual([]); // the right ticket, but that drag is over
  });
  it('an earlier drag ending late does not cancel the current one', () => {
    const [first, second] = [{}, {}] as Record<string, string>[];
    startPathDrag(event(first), ['/tmp/1']);
    startPathDrag(event(second), ['/tmp/2']);
    expect(readDraggedPaths(event(first))).toEqual([]);
    expect(readDraggedPaths(event(second))).toEqual(['/tmp/2']);
  });
});
