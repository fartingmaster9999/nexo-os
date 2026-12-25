import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexedDbDriver } from '@/fs/idb-driver';
import { MemoryDriver } from '@/fs/memory-driver';
import * as path from '@/fs/path';
import type { FsDriver } from '@/fs/types';
import { MAX_VERSIONS, VirtualFileSystem } from '@/fs/vfs';

let counter = 0;
const drivers: [string, () => Promise<FsDriver>][] = [
  ['memory', async () => new MemoryDriver()],
  ['indexeddb', () => IndexedDbDriver.open(`test-${++counter}`)],
];

describe('paths', () => {
  it('normalizes and never climbs above root', () => {
    expect(path.normalize('/a//b/./../c/')).toBe('/a/c');
    expect(path.normalize('/../../etc')).toBe('/etc');
    expect(path.resolve('/a/b', '../c')).toBe('/a/c');
    expect(path.resolve('/a', '~/x')).toBe('/home/nexo/x');
  });
  it('handles names', () => {
    expect(path.extname('/a/.profile')).toBe('');
    expect(path.extname('/a/X.TXT')).toBe('.txt');
    expect(path.numberedName('a.txt', 2)).toBe('a (2).txt');
    for (const bad of ['', '  ', '.', '..', 'a/b', 'a\0b', 'x'.repeat(256)]) expect(() => path.assertValidName(bad)).toThrow();
  });
});

describe.each(drivers)('VFS on %s', (_name, make) => {
  let fs: VirtualFileSystem;
  beforeEach(async () => {
    fs = new VirtualFileSystem(await make(), 1000);
    await fs.init();
    await fs.mkdir('/home/nexo/Desktop', { recursive: true });
    await fs.mkdir('/w');
  });
  const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (e) => e.code);

  it('writes, reads, appends and records metadata', async () => {
    await fs.writeText('/w/a.txt', 'héllo');
    await fs.writeText('/w/a.txt', '!', { append: true });
    expect(await fs.readText('/w/a.txt')).toBe('héllo!');
    const stat = await fs.stat('/w/a.txt');
    expect(stat).toMatchObject({ size: 7, mime: 'text/plain', kind: 'file' });
    expect((await fs.usage()).used).toBe(7);
  });
  it('reports precise error codes', async () => {
    await fs.writeText('/w/f', 'x');
    expect(await code(fs.readText('/nope'))).toBe('ENOENT');
    expect(await code(fs.readText('/w'))).toBe('EISDIR');
    expect(await code(fs.list('/w/f'))).toBe('ENOTDIR');
    expect(await code(fs.writeText('/w/f/g', 'x'))).toBe('ENOTDIR');
    expect(await code(fs.mkdir('/w'))).toBe('EEXIST');
    expect(await code(fs.remove('/w'))).toBe('ENOTEMPTY');
    expect(await code(fs.remove('/home/nexo', { recursive: true }))).toBe('EACCES');
    expect(await code(fs.move('/w', '/w/inner'))).toBe('EINVAL');
    expect(await code(fs.writeText('/missing/f', 'x'))).toBe('ENOENT');
  });
  it('moves trees without touching their contents', async () => {
    await fs.mkdir('/w/dir/sub', { recursive: true });
    await fs.writeText('/w/dir/sub/f.txt', 'deep');
    const { id } = await fs.stat('/w/dir');
    await fs.move('/w/dir', '/w/renamed');
    expect(await fs.readText('/w/renamed/sub/f.txt')).toBe('deep');
    expect((await fs.stat('/w/renamed')).id).toBe(id);
    expect(await fs.exists('/w/dir')).toBe(false);
  });
  it('refuses to clobber unless asked', async () => {
    await fs.writeText('/w/a', '1');
    await fs.writeText('/w/b', '22');
    expect(await code(fs.move('/w/a', '/w/b'))).toBe('EEXIST');
    await fs.move('/w/a', '/w/b', { overwrite: true });
    expect(await fs.readText('/w/b')).toBe('1');
    expect((await fs.usage()).used).toBe(1);
  });
  it('copies deeply and independently', async () => {
    await fs.mkdir('/w/d');
    await fs.writeText('/w/d/f', 'abc');
    await fs.copy('/w/d', '/w/e');
    await fs.writeText('/w/e/f', 'changed');
    expect(await fs.readText('/w/d/f')).toBe('abc');
    expect((await fs.usage()).used).toBe(10);
  });
  it('enforces capacity and rolls the whole operation back', async () => {
    await fs.mkdir('/w/d');
    await fs.writeText('/w/d/1', 'x'.repeat(300));
    await fs.writeText('/w/d/2', 'x'.repeat(300));
    expect(await code(fs.copy('/w/d', '/w/copy'))).toBe('ENOSPC');
    expect(await fs.exists('/w/copy')).toBe(false);
    expect((await fs.usage()).used).toBe(600);
  });
  it('trashes, restores to a recreated folder, and empties', async () => {
    await fs.mkdir('/w/d');
    await fs.writeText('/w/d/f.txt', 'keep');
    await fs.trash('/w/d/f.txt');
    await fs.remove('/w/d');
    const [item] = await fs.list(path.TRASH);
    expect(item!.trashedFrom).toBe('/w/d/f.txt');
    expect(await fs.restore(item!.path)).toBe('/w/d/f.txt');
    expect((await fs.stat('/w/d/f.txt')).trashedFrom).toBeUndefined();
    await fs.trash('/w/d');
    await fs.emptyTrash();
    expect(await fs.list(path.TRASH)).toEqual([]);
    expect((await fs.usage()).used).toBe(0);
  });
  it('serializes concurrent writers', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => code(fs.writeText('/w/one', 'x', { exclusive: true }))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect((await fs.list('/w')).length).toBe(1);
  });
  it('emits changes only for committed work', async () => {
    const seen: string[][] = [];
    fs.watch((c) => seen.push(c.paths));
    await fs.writeText('/w/a', '1');
    await code(fs.mkdir('/w'));
    expect(seen).toEqual([['/w/a', '/w']]);
  });
  it('searches names below a folder and skips hidden ones', async () => {
    await fs.mkdir('/home/nexo/Desktop/Deep');
    await fs.writeText('/home/nexo/Desktop/Deep/Report.md', '');
    await fs.trash('/home/nexo/Desktop/Deep/Report.md');
    await fs.writeText('/home/nexo/Desktop/Deep/report2.md', '');
    expect((await fs.search('REPORT')).map((e) => e.name)).toEqual(['report2.md']);
  });
  it('finds text inside files, and says where', async () => {
    const dir = '/home/nexo/Desktop';
    await fs.writeText(`${dir}/a.md`, 'first\n  the Needle is here  \nneedle');
    await fs.writeText(`${dir}/.hidden.txt`, 'needle');
    await fs.writeBytes(`${dir}/b.png`, new TextEncoder().encode('needle'));
    expect((await fs.searchText('needle')).map((m) => [m.entry.path, m.line, m.text])).toEqual([[`${dir}/a.md`, 2, 'the Needle is here']]);
    expect(await fs.searchText('needle', '/w')).toEqual([]);
    const stop = new AbortController();
    stop.abort();
    expect(await fs.searchText('needle', undefined, { signal: stop.signal })).toEqual([]);
  });
});

describe.each(drivers)('file history on %s', (_name, make) => {
  let fs: VirtualFileSystem;
  let now = 1_800_000_000_000;
  const later = (ms: number) => { now += ms; };
  const held = async (file: string) => Promise.all((await fs.versions(file)).map(async (v) => new TextDecoder().decode(await fs.readVersion(file, v.id))));
  beforeEach(async () => {
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    fs = new VirtualFileSystem(await make(), 1000);
    fs.history = true;
    await fs.init();
    await fs.mkdir('/w');
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps what a save replaced, at most once a minute', async () => {
    for (const text of ['one', 'two', 'three', 'four']) { await fs.writeText('/w/a', text); later(25_000); }
    expect(await held('/w/a')).toEqual(['one']);
    later(60_000);
    await fs.writeText('/w/a', 'five!');
    expect(await held('/w/a')).toEqual(['four', 'one']);
    later(60_000);
    await fs.writeText('/w/a', 'five!'); // nothing changed
    expect(await held('/w/a')).toHaveLength(2);
  });
  it('always keeps a file that is about to lose most of itself', async () => {
    await fs.writeText('/w/a', 'a long and careful text');
    later(1000);
    await fs.writeText('/w/a', 'a long and careful text!');
    later(1000);
    await fs.writeText('/w/a', '');
    expect((await held('/w/a'))[0]).toBe('a long and careful text!');
  });
  it('restores a version without losing the present one, and follows a renamed file', async () => {
    await fs.writeText('/w/a', 'old');
    later(90_000);
    await fs.writeText('/w/a', 'new');
    await fs.move('/w/a', '/w/b');
    const [version] = await fs.versions('/w/b');
    later(1000);
    await fs.restoreVersion('/w/b', version!.id);
    expect(await fs.readText('/w/b')).toBe('old');
    expect(await held('/w/b')).toContain('new');
    await fs.writeText('/w/other', 'x');
    await expect(fs.readVersion('/w/other', version!.id)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.restoreVersion('/w/other', version!.id)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('counts towards the space used, never appears in a folder, and goes with the file', async () => {
    await fs.writeText('/w/a', 'x'.repeat(100));
    later(90_000);
    await fs.writeText('/w/a', 'y'.repeat(60));
    expect((await fs.usage()).used).toBe(160);
    expect(await fs.historySize()).toBe(100);
    expect((await fs.list('/w')).map((e) => e.name)).toEqual(['a']);
    await fs.copy('/w/a', '/w/copy');
    expect(await fs.versions('/w/copy')).toEqual([]);
    await fs.remove('/w/copy');
    await fs.remove('/w/a');
    expect((await fs.usage()).used).toBe(0);
  });
  it('clears everything, and makes way when the disk is full', async () => {
    await fs.writeText('/w/a', 'x'.repeat(400));
    later(90_000);
    await fs.writeText('/w/a', 'y'.repeat(500));
    expect((await fs.usage()).used).toBe(900);
    await fs.clearHistory();
    expect((await fs.usage()).used).toBe(500);
    later(90_000);
    await fs.writeText('/w/a', 'z'.repeat(600)); // no room to keep the old one as well: the save matters more
    expect(await fs.readText('/w/a')).toBe('z'.repeat(600));
    expect((await fs.usage()).used).toBe(600);
  });
  it('never lets old versions stand in the way of new files', async () => {
    await fs.writeText('/w/a', 'x'.repeat(400));
    later(90_000);
    await fs.writeText('/w/a', 'y'.repeat(500));
    await fs.writeText('/w/b', 'z'.repeat(300)); // 1,200 in all, of which 400 is history
    expect(await fs.readText('/w/b')).toHaveLength(300);
    await fs.copy('/w/b', '/w/c').then(() => expect.unreachable(), (e) => expect(e.code).toBe('ENOSPC'));
    const used = (await fs.usage()).used;
    expect(used).toBeLessThanOrEqual(1000);
    expect(used).toBe(800 + await fs.historySize());
  });
  it('keeps a limited number, recent ones closest together, and the first', async () => {
    for (let i = 0; i <= MAX_VERSIONS + 15; i++) { await fs.writeText('/w/a', `v${i}`); later(90_000); }
    const texts = await held('/w/a');
    expect(texts).toHaveLength(MAX_VERSIONS);
    expect(texts.at(-1)).toBe('v0');
    expect(texts.slice(0, 3)).toEqual([MAX_VERSIONS + 14, MAX_VERSIONS + 13, MAX_VERSIONS + 12].map((n) => `v${n}`));
  });
});
