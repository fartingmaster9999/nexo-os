import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IndexedDbDriver } from '@/fs/idb-driver';
import { MemoryDriver } from '@/fs/memory-driver';
import * as path from '@/fs/path';
import type { FsDriver } from '@/fs/types';
import { VirtualFileSystem } from '@/fs/vfs';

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
});
