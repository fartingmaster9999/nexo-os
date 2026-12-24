import { FsError, toFsError } from './errors';
import { mimeFor } from './mime';
import * as p from './path';
import type { FsChange, FsDriver, FsEntry, FsTx, NodeRecord, TreeEntry } from './types';

export const ROOT_ID = 'root';
export const DEFAULT_CAPACITY = 500_000_000;
export const MAX_FILE_SIZE = 64_000_000;

/** Directories the desktop depends on. They can be filled, but not removed or renamed. */
const PROTECTED = new Set(['/', '/home', p.HOME, p.DESKTOP, p.TRASH]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const RESET = 'reset';
/** Messages from other tabs are input like any other: only canonical absolute paths get through. */
export const readPaths = (data: unknown): string[] =>
  Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string' && x.length < 32_768 && p.normalize(x) === x) : [];

export interface WriteOptions {
  /** Fail with EEXIST instead of replacing an existing file. */
  exclusive?: boolean;
  append?: boolean;
}

/**
 * The one filesystem API used by the shell and by every app. It owns path resolution, validation,
 * quota accounting and change events; where bytes live is the driver's business.
 */
export class VirtualFileSystem {
  private listeners = new Set<(change: FsChange) => void>();
  private channel: BroadcastChannel | null = null;
  private epoch = '';
  /** Called when this disk has been erased elsewhere, so everything on screen is out of date. */
  onReset: () => void = () => undefined;

  constructor(readonly driver: FsDriver, readonly capacity = DEFAULT_CAPACITY) {
    if (driver.persistent && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('nexo-os-fs');
      this.channel.onmessage = (e: MessageEvent<unknown>) => {
        if (e.data === RESET) return this.onReset();
        const paths = readPaths(e.data);
        if (paths.length) this.notify({ paths, origin: 'remote' });
      };
    }
  }

  dispose(): void {
    this.channel?.close();
    this.listeners.clear();
  }

  /**
   * Create the root, and the given items, on first use. Resolves true when the disk is brand new.
   * It is one transaction, so two tabs starting together cannot both do it, or see half of it.
   */
  async init(initial: TreeEntry[] = []): Promise<boolean> {
    return this.driver.transaction('readwrite', async (tx) => {
      this.epoch = await tx.getEpoch();
      if (await tx.get(ROOT_ID)) return false;
      const now = Date.now();
      await tx.put({ id: ROOT_ID, parentId: '', name: '', kind: 'directory', size: 0, mime: '', createdAt: now, modifiedAt: now, rev: 1 });
      await this.plantIn(tx, initial, new Set());
      return true;
    });
  }

  /**
   * Erase the whole disk, in one transaction. Nothing has to close first, so another tab cannot
   * block it, and the new epoch makes every tab mounted before now unable to write again.
   */
  async reset(epoch: string): Promise<void> {
    try {
      await this.driver.transaction('readwrite', async (tx) => {
        await tx.clear();
        await tx.setEpoch(epoch);
      });
    } catch (error) {
      throw toFsError(error, '/');
    }
  }
  announceReset(): void {
    this.channel?.postMessage(RESET);
  }

  watch(listener: (change: FsChange) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  stat(path: string): Promise<FsEntry> {
    return this.read(path, async (tx, at) => ({ ...(await this.need(tx, at)), path: at }));
  }

  async exists(path: string): Promise<boolean> {
    return this.read(path, async (tx, at) => (await this.find(tx, at)) !== undefined);
  }

  /** Directory listing: folders first, then natural name order. */
  list(path: string): Promise<FsEntry[]> {
    return this.read(path, async (tx, at) => {
      const dir = await this.needDir(tx, at);
      return (await tx.children(dir.id)).map((n) => ({ ...n, path: p.join(at, n.name) })).sort(compareEntries);
    });
  }

  readBytes(path: string): Promise<Uint8Array> {
    return this.read(path, async (tx, at) => {
      const node = await this.need(tx, at);
      if (node.kind === 'directory') throw new FsError('EISDIR', at);
      return (await tx.readContent(node.id)) ?? new Uint8Array();
    });
  }

  async readText(path: string): Promise<string> {
    return decoder.decode(await this.readBytes(path));
  }

  /** Total size and item count of a file or a whole tree. */
  measure(path: string): Promise<{ bytes: number; files: number; directories: number }> {
    return this.read(path, async (tx, at) => {
      const total = { bytes: 0, files: 0, directories: 0 };
      const walk = async (node: NodeRecord): Promise<void> => {
        if (node.kind === 'file') {
          total.files++;
          total.bytes += node.size;
          return;
        }
        total.directories++;
        for (const child of await tx.children(node.id)) await walk(child);
      };
      await walk(await this.need(tx, at));
      return total;
    });
  }

  /** Case-insensitive name search below `path`. Hidden folders are skipped. */
  search(query: string, path = p.HOME, limit = 30): Promise<FsEntry[]> {
    const needle = query.toLowerCase();
    return this.read(path, async (tx, at) => {
      const hits: FsEntry[] = [];
      const queue: { id: string; path: string }[] = [{ id: (await this.needDir(tx, at)).id, path: at }];
      for (let dir = queue.shift(); dir && hits.length < limit; dir = queue.shift()) {
        for (const node of await tx.children(dir.id)) {
          if (node.name.startsWith('.')) continue;
          const nodePath = p.join(dir.path, node.name);
          if (node.name.toLowerCase().includes(needle) && hits.length < limit) hits.push({ ...node, path: nodePath });
          if (node.kind === 'directory') queue.push({ id: node.id, path: nodePath });
        }
      }
      return hits;
    });
  }

  async usage(): Promise<{ used: number; capacity: number }> {
    const used = await this.driver.transaction('readonly', (tx) => tx.getUsage());
    return { used, capacity: this.capacity };
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  mkdir(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    return this.write(path, async (tx, at, touched) => {
      if (options.recursive) {
        await this.ensureDir(tx, at, touched);
        return;
      }
      if (await this.find(tx, at)) throw new FsError('EEXIST', at);
      const parent = await this.needDir(tx, p.dirname(at));
      await this.create(tx, parent, p.basename(at), 'directory');
      touched.add(p.dirname(at));
    });
  }

  writeText(path: string, text: string, options?: WriteOptions): Promise<void> {
    return this.writeBytes(path, encoder.encode(text), options);
  }

  writeBytes(path: string, bytes: Uint8Array, options: WriteOptions = {}): Promise<void> {
    return this.write(path, async (tx, at, touched) => {
      const existing = await this.find(tx, at);
      if (existing?.kind === 'directory') throw new FsError('EISDIR', at);
      if (existing && options.exclusive) throw new FsError('EEXIST', at);
      let data = bytes;
      if (options.append && existing) {
        const old = (await tx.readContent(existing.id)) ?? new Uint8Array();
        data = new Uint8Array(old.length + bytes.length);
        data.set(old);
        data.set(bytes, old.length);
      }
      if (data.length > MAX_FILE_SIZE) throw new FsError('EFBIG', at, 'Files are limited to 64 MB');
      await this.charge(tx, data.length - (existing?.size ?? 0), at);
      const node = existing ?? (await this.create(tx, await this.needDir(tx, p.dirname(at)), p.basename(at), 'file'));
      await tx.writeContent(node.id, data);
      await tx.put({ ...node, size: data.length, modifiedAt: Date.now(), rev: node.rev + 1 });
      touched.add(at).add(p.dirname(at));
    });
  }

  /** Create an empty file, or bump the modified time of an existing node. */
  touch(path: string): Promise<void> {
    return this.write(path, async (tx, at, touched) => {
      const existing = await this.find(tx, at);
      if (existing) await tx.put({ ...existing, modifiedAt: Date.now(), rev: existing.rev + 1 });
      else {
        const node = await this.create(tx, await this.needDir(tx, p.dirname(at)), p.basename(at), 'file');
        await tx.writeContent(node.id, new Uint8Array());
      }
      touched.add(p.dirname(at));
    });
  }

  remove(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    return this.write(path, async (tx, at, touched) => {
      this.guard(at);
      const node = await this.need(tx, at);
      if (node.kind === 'directory' && !options.recursive && (await tx.children(node.id)).length) {
        throw new FsError('ENOTEMPTY', at);
      }
      await this.charge(tx, -(await this.destroy(tx, node)), at);
      touched.add(p.dirname(at)).add(at);
    });
  }

  /** Move or rename. `to` is the full destination path, not the folder to move into. */
  move(from: string, to: string, options: { overwrite?: boolean } = {}): Promise<void> {
    return this.write(from, async (tx, src, touched) => {
      const dest = p.normalize(to);
      this.guard(src);
      const node = await this.need(tx, src);
      if (src === dest) return;
      if (p.isInside(dest, src)) throw new FsError('EINVAL', src, 'Cannot move a folder into itself');
      const parent = await this.needDir(tx, p.dirname(dest));
      await this.clearTarget(tx, node, dest, options.overwrite);
      const name = p.basename(dest);
      p.assertValidName(name);
      const { trashedFrom: _dropped, ...rest } = node;
      await tx.put({ ...rest, parentId: parent.id, name, mime: node.kind === 'file' ? mimeFor(name) : '', rev: node.rev + 1 });
      touched.add(p.dirname(src)).add(p.dirname(dest)).add(src);
    });
  }

  copy(from: string, to: string, options: { overwrite?: boolean } = {}): Promise<void> {
    return this.write(from, async (tx, src, touched) => {
      const dest = p.normalize(to);
      const node = await this.need(tx, src);
      if (src === dest) throw new FsError('EINVAL', src, 'Source and destination are the same');
      if (p.isInside(dest, src)) throw new FsError('EINVAL', src, 'Cannot copy a folder into itself');
      const parent = await this.needDir(tx, p.dirname(dest));
      await this.clearTarget(tx, node, dest, options.overwrite);
      const clone = async (source: NodeRecord, target: NodeRecord, name: string): Promise<void> => {
        const made = await this.create(tx, target, name, source.kind);
        if (source.kind === 'file') {
          await this.charge(tx, source.size, dest);
          await tx.writeContent(made.id, (await tx.readContent(source.id)) ?? new Uint8Array());
          await tx.put({ ...made, size: source.size });
        } else {
          for (const child of await tx.children(source.id)) await clone(child, made, child.name);
        }
      };
      await clone(node, parent, p.basename(dest));
      touched.add(p.dirname(dest)).add(dest);
    });
  }

  /**
   * Add many files and folders at once: all of them, or none. Files that are already there are left
   * alone, and a different file of the same name is added beside them under a new name.
   */
  plant(entries: TreeEntry[]): Promise<{ added: number; renamed: number }> {
    return this.write('/', (tx, _at, touched) => this.plantIn(tx, entries, touched));
  }

  /** First unused variant of `name` in `dir`: "a.txt", "a (2).txt", … */
  async freeName(dir: string, name: string): Promise<string> {
    const taken = new Set((await this.list(dir)).map((e) => e.name));
    let candidate = name;
    for (let n = 2; taken.has(candidate); n++) candidate = p.numberedName(name, n);
    return candidate;
  }

  // ── Trash ──────────────────────────────────────────────────────────────────

  trash(path: string): Promise<void> {
    return this.write(path, async (tx, at, touched) => {
      this.guard(at);
      if (p.isInside(at, p.TRASH)) throw new FsError('EINVAL', at, 'Already in the trash');
      const node = await this.need(tx, at);
      const bin = await this.ensureDir(tx, p.TRASH, touched);
      const name = await this.freeNameIn(tx, bin.id, node.name);
      await tx.put({ ...node, parentId: bin.id, name, trashedFrom: at, rev: node.rev + 1 });
      touched.add(p.dirname(at)).add(p.TRASH).add(at);
    });
  }

  /** Put a trashed item back, recreating its folder if that has gone. Resolves to the final path. */
  restore(path: string): Promise<string> {
    return this.write(path, async (tx, at, touched) => {
      const node = await this.need(tx, at);
      if (!node.trashedFrom) throw new FsError('EINVAL', at, 'Item has no original location');
      const { trashedFrom, ...rest } = node;
      const dir = p.dirname(trashedFrom);
      const parent = await this.ensureDir(tx, dir, touched);
      const name = await this.freeNameIn(tx, parent.id, p.basename(trashedFrom));
      await tx.put({ ...rest, parentId: parent.id, name, rev: node.rev + 1 });
      touched.add(dir).add(p.TRASH);
      return p.join(dir, name);
    });
  }

  emptyTrash(): Promise<void> {
    return this.write(p.TRASH, async (tx, at, touched) => {
      const bin = await this.find(tx, at);
      if (!bin) return;
      let freed = 0;
      for (const node of await tx.children(bin.id)) freed += await this.destroy(tx, node);
      await this.charge(tx, -freed, at);
      touched.add(at);
    });
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private async plantIn(tx: FsTx, entries: TreeEntry[], touched: Set<string>): Promise<{ added: number; renamed: number }> {
    const result = { added: 0, renamed: 0 };
    for (const { path, data } of entries) {
      if (!data) {
        await this.ensureDir(tx, path, touched);
        continue;
      }
      if (data.length > MAX_FILE_SIZE) throw new FsError('EFBIG', path, 'Files are limited to 64 MB');
      const wanted = p.basename(path);
      const parent = await this.ensureDir(tx, p.dirname(path), touched);
      const existing = await tx.child(parent.id, wanted);
      if (existing?.kind === 'file' && existing.size === data.length) {
        const old = (await tx.readContent(existing.id)) ?? new Uint8Array();
        if (old.every((byte, i) => byte === data[i])) continue;
      }
      const name = existing ? await this.freeNameIn(tx, parent.id, wanted) : wanted;
      await this.charge(tx, data.length, path);
      const node = await this.create(tx, parent, name, 'file');
      await tx.writeContent(node.id, data);
      await tx.put({ ...node, size: data.length });
      touched.add(p.dirname(path));
      result.added++;
      if (existing) result.renamed++;
    }
    return result;
  }

  private async read<T>(path: string, run: (tx: FsTx, at: string) => Promise<T>): Promise<T> {
    const at = p.normalize(path);
    try {
      return await this.driver.transaction('readonly', (tx) => run(tx, at));
    } catch (error) {
      throw toFsError(error, at);
    }
  }

  private async write<T>(path: string, run: (tx: FsTx, at: string, touched: Set<string>) => Promise<T>): Promise<T> {
    const at = p.normalize(path);
    const touched = new Set<string>();
    let result: T;
    try {
      result = await this.driver.transaction('readwrite', async (tx) => {
        if ((await tx.getEpoch()) !== this.epoch) throw new FsError('ESTALE', '');
        return run(tx, at, touched);
      });
    } catch (error) {
      if (error instanceof FsError && error.code === 'ESTALE') this.onReset();
      throw toFsError(error, at);
    }
    if (touched.size) {
      const paths = [...touched];
      this.notify({ paths, origin: 'local' });
      this.channel?.postMessage(paths);
    }
    return result;
  }

  private notify(change: FsChange): void {
    for (const listener of this.listeners) {
      // One broken window must not stop the others from hearing about the change.
      try { listener(change); } catch (error) { console.error('A filesystem listener failed', error); }
    }
  }

  private guard(path: string): void {
    if (PROTECTED.has(path)) throw new FsError('EACCES', path, 'This folder is required by the system');
  }

  private async find(tx: FsTx, path: string): Promise<NodeRecord | undefined> {
    let node = await tx.get(ROOT_ID);
    for (const name of p.segments(path)) {
      if (!node) return undefined;
      if (node.kind !== 'directory') throw new FsError('ENOTDIR', path);
      node = await tx.child(node.id, name);
    }
    return node;
  }

  private async need(tx: FsTx, path: string): Promise<NodeRecord> {
    const node = await this.find(tx, path);
    if (!node) throw new FsError('ENOENT', path);
    return node;
  }

  private async needDir(tx: FsTx, path: string): Promise<NodeRecord> {
    const node = await this.need(tx, path);
    if (node.kind !== 'directory') throw new FsError('ENOTDIR', path);
    return node;
  }

  private async ensureDir(tx: FsTx, path: string, touched: Set<string>): Promise<NodeRecord> {
    let node = await this.needDir(tx, '/');
    let at = '/';
    for (const name of p.segments(path)) {
      let next = await tx.child(node.id, name);
      if (!next) {
        next = await this.create(tx, node, name, 'directory');
        touched.add(at);
      }
      at = p.join(at, name);
      if (next.kind !== 'directory') throw new FsError('ENOTDIR', at);
      node = next;
    }
    return node;
  }

  private async create(tx: FsTx, parent: NodeRecord, name: string, kind: NodeRecord['kind']): Promise<NodeRecord> {
    p.assertValidName(name);
    const now = Date.now();
    const node: NodeRecord = {
      id: crypto.randomUUID(), parentId: parent.id, name, kind, size: 0,
      mime: kind === 'file' ? mimeFor(name) : '', createdAt: now, modifiedAt: now, rev: 1,
    };
    await tx.put(node);
    return node;
  }

  /** Make room at `dest`, honouring `overwrite` for file-over-file only. */
  private async clearTarget(tx: FsTx, source: NodeRecord, dest: string, overwrite = false): Promise<void> {
    const target = await this.find(tx, dest);
    if (!target) return;
    if (!overwrite) throw new FsError('EEXIST', dest);
    if (target.kind === 'directory') throw new FsError('EISDIR', dest);
    if (source.kind === 'directory') throw new FsError('ENOTDIR', dest);
    await this.charge(tx, -(await this.destroy(tx, target)), dest);
  }

  private async destroy(tx: FsTx, node: NodeRecord): Promise<number> {
    let freed = node.size;
    if (node.kind === 'directory') {
      for (const child of await tx.children(node.id)) freed += await this.destroy(tx, child);
    } else {
      await tx.deleteContent(node.id);
    }
    await tx.delete(node.id);
    return freed;
  }

  private async charge(tx: FsTx, delta: number, path: string): Promise<void> {
    if (!delta) return;
    const next = Math.max(0, (await tx.getUsage()) + delta);
    if (delta > 0 && next > this.capacity) throw new FsError('ENOSPC', path);
    await tx.setUsage(next);
  }

  private async freeNameIn(tx: FsTx, parentId: string, name: string): Promise<string> {
    let candidate = name;
    for (let n = 2; await tx.child(parentId, candidate); n++) candidate = p.numberedName(name, n);
    return candidate;
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const compareEntries = (a: NodeRecord, b: NodeRecord): number =>
  a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === 'directory' ? -1 : 1;
