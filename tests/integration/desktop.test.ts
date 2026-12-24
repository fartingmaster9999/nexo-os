// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportHome, importHome } from '@/system/backup';
import { transfer } from '@/system/file-actions';
import { mountFilesystem, vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { useNotifications } from '@/system/notifications';
import { restoreSession, startSessionSaver } from '@/system/session';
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
  it.each(['../../etc/passwd', '/etc/x', 'a/../../b', '.trash/x', 'a//b'])('rejects the unsafe path %s before writing anything', async (path) => {
    const fresh = new VirtualFileSystem(new MemoryDriver());
    await fresh.init();
    const backup = { format: 'nexo-os-backup', version: 1, entries: [{ path: 'ok.txt', kind: 'file', data: '' }, { path, kind: 'file', data: '' }] };
    await expect(importHome(fresh, JSON.stringify(backup))).rejects.toThrow('unsafe');
    expect(await fresh.list('/')).toEqual([]);
  });
});
