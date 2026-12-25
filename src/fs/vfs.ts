import { FsError, toFsError } from './errors';
import { isTextMime, mimeFor } from './mime';
import * as p from './path';
import type { FsChange, FsDriver, FsEntry, FsTx, NodeRecord, TreeEntry } from './types';

export const ROOT_ID = 'root';
export const DEFAULT_CAPACITY = 500_000_000;
export const MAX_FILE_SIZE = 64_000_000;

/** File history: how much is kept, and how often a file being edited gets a new entry. */
export const MAX_VERSIONS = 20;
const MAX_VERSION_SIZE = 4_000_000;
const VERSION_INTERVAL = 60_000;
/**
 * Earlier versions are nodes whose parent is no folder but the file they belong to. No path leads
 * to them, so nothing else sees them, and older releases of NexoOS can still use the same disk.
 */
const versionsOf = (id: string) => `@${id}`;

/** What a file held before it was written over. */
export interface FileVersion {
  id: string;
  size: number;
  /** When this content was last written. */
  modifiedAt: number;
}
/** A line of a text file that contains what was searched for. */
export interface TextMatch { entry: FsEntry; line: number; text: string }

/** Directories the desktop depends on. They can be filled, but not removed or renamed. */
const PROTECTED = new Set(['/', '/home', p.HOME, p.DESKTOP, p.TRASH]);

/** Larger text files are left out of searches inside files. */
const MAX_SEARCHED_SIZE = 1_000_000;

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
  /** Keep what files held before they are written over. */
  history = false;
  /** Work done since startup, for System Monitor. */
  readonly stats = { reads: 0, writes: 0 };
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

  /** A folder with everything in it, except `skip`, as it is at one moment. */
  tree(path: string, { skip, limit }: { skip: string; limit: number }): Promise<TreeEntry[]> {
    return this.read(path, async (tx, at) => {
      const found: { path: string; node: NodeRecord }[] = [];
      const walk = async (dir: NodeRecord, from: string): Promise<void> => {
        for (const node of (await tx.children(dir.id)).sort(compareEntries)) {
          const next = p.join(from, node.name);
          if (next === skip) continue;
          found.push({ path: next, node });
          if (node.kind === 'directory') await walk(node, next);
        }
      };
      await walk(await this.needDir(tx, at), at);
      if (found.reduce((sum, { node }) => sum + node.size, 0) > limit) throw new FsError('EFBIG', at);
      const out: TreeEntry[] = [];
      for (const { path: to, node } of found) out.push({ path: to, data: node.kind === 'directory' ? null : (await tx.readContent(node.id)) ?? new Uint8Array() });
      return out;
    });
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

  /**
   * Case-insensitive search inside text files. Reads a few files per transaction, so that saving a
   * file never waits for a long search.
   */
  async searchText(query: string, path = p.HOME, { limit = 20, signal }: { limit?: number; signal?: AbortSignal } = {}): Promise<TextMatch[]> {
    const needle = query.toLowerCase();
    const files = await this.read(path, async (tx, at) => {
      const out: FsEntry[] = [];
      const queue = [{ id: (await this.needDir(tx, at)).id, path: at }];
      for (let dir = queue.shift(); dir && !signal?.aborted; dir = queue.shift()) {
        for (const node of await tx.children(dir.id)) {
          if (node.name.startsWith('.')) continue;
          const entry = { ...node, path: p.join(dir.path, node.name) };
          if (node.kind === 'directory') queue.push(entry);
          else if (node.size && node.size <= MAX_SEARCHED_SIZE && isTextMime(node.mime)) out.push(entry);
        }
      }
      return out;
    });
    const hits: TextMatch[] = [];
    for (let i = 0; i < files.length && hits.length < limit && !signal?.aborted; i += 16) {
      const batch = files.slice(i, i + 16);
      const texts = await this.read(path, (tx) => Promise.all(batch.map((f) => tx.readContent(f.id))));
      batch.forEach((entry, n) => {
        const text = decoder.decode(texts[n]);
        const at = text.toLowerCase().indexOf(needle);
        if (at < 0 || hits.length >= limit) return;
        const start = text.lastIndexOf('\n', at - 1) + 1;
        const end = text.indexOf('\n', at);
        const from = Math.max(start, at - 40);
        hits.push({ entry, line: text.slice(0, at).split('\n').length, text: (from > start ? '…' : '') + text.slice(from, Math.min(end < 0 ? text.length : end, at + 120)).trim() });
      });
    }
    return hits;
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
      if (existing && this.history) await this.keepVersion(tx, existing, data);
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
  move(from: string, to: string, options: { overwrite?: boolean; id?: string } = {}): Promise<void> {
    return this.write(from, async (tx, src, touched) => {
      const dest = p.normalize(to);
      this.guard(src);
      const node = await this.need(tx, src, options.id);
      if (src === dest) return;
      if (p.isInside(dest, src)) throw new FsError('EINVAL', src, 'Cannot move a folder into itself');
      const parent = await this.needDir(tx, p.dirname(dest));
      const replaced = await this.targetOf(tx, node, dest, options.overwrite);
      if (replaced) await this.replace(tx, replaced, node, dest);
      const name = p.basename(dest);
      p.assertValidName(name);
      const { trashedFrom, ...rest } = node;
      // Something in the trash remembers where it came from, however it got there.
      const origin = p.dirname(dest) !== p.TRASH ? undefined : trashedFrom ?? (p.isInside(src, p.TRASH) ? undefined : src);
      await tx.put({ ...rest, ...(origin && { trashedFrom: origin }), parentId: parent.id, name, mime: node.kind === 'file' ? mimeFor(name) : '', rev: node.rev + 1 });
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
      const replaced = await this.targetOf(tx, node, dest, options.overwrite);
      if (replaced) {
        // Written over rather than replaced, so that what it held stays in its history.
        const data = (await tx.readContent(node.id)) ?? new Uint8Array();
        await this.charge(tx, data.length - replaced.size, dest);
        if (this.history) await this.keepVersion(tx, replaced, data, { always: true });
        await tx.writeContent(replaced.id, data);
        await tx.put({ ...replaced, size: data.length, modifiedAt: Date.now(), rev: replaced.rev + 1 });
        touched.add(p.dirname(dest)).add(dest);
        return;
      }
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
  freeName(dir: string, name: string): Promise<string> {
    return this.read(dir, async (tx, at) => this.freeNameIn(tx, (await this.needDir(tx, at)).id, name));
  }

  // ── History ────────────────────────────────────────────────────────────────

  /** Earlier versions of a file, newest first. They follow it when it is renamed or moved. */
  versions(path: string): Promise<FileVersion[]> {
    return this.read(path, async (tx, at) => (await tx.children(versionsOf((await this.need(tx, at)).id)))
      .sort((a, b) => b.modifiedAt - a.modifiedAt).map(({ id, size, modifiedAt }) => ({ id, size, modifiedAt })));
  }

  readVersion(path: string, version: string): Promise<Uint8Array> {
    return this.read(path, async (tx, at) => {
      await this.needVersion(tx, await this.need(tx, at), version);
      return (await tx.readContent(version)) ?? new Uint8Array();
    });
  }

  /** Bring an earlier version back. What the file holds now becomes a version itself. */
  restoreVersion(path: string, version: string): Promise<void> {
    return this.write(path, async (tx, at, touched) => {
      const node = await this.need(tx, at);
      await this.needVersion(tx, node, version);
      const data = (await tx.readContent(version)) ?? new Uint8Array();
      await this.charge(tx, data.length - node.size, at);
      await this.keepVersion(tx, node, data, { restoring: version });
      await tx.writeContent(node.id, data);
      await tx.put({ ...node, size: data.length, modifiedAt: Date.now(), rev: node.rev + 1 });
      touched.add(at).add(p.dirname(at));
    });
  }

  /** Space taken by earlier versions, everywhere on the disk. */
  historySize(): Promise<number> {
    return this.read('/', async (tx) => {
      let total = 0;
      await this.eachFile(tx, async (file) => { for (const v of await tx.children(versionsOf(file.id))) total += v.size; });
      return total;
    });
  }

  clearHistory(): Promise<void> {
    return this.write('/', async (tx, at) => {
      let freed = 0;
      await this.eachFile(tx, async (file) => { freed += await this.forget(tx, file); });
      await this.charge(tx, -freed, at);
    });
  }

  // ── Trash ──────────────────────────────────────────────────────────────────

  /** Resolves to where the item is now. */
  trash(path: string, id?: string): Promise<string> {
    return this.write(path, async (tx, at, touched) => {
      this.guard(at);
      if (p.isInside(at, p.TRASH)) throw new FsError('EINVAL', at, 'Already in the trash');
      const node = await this.need(tx, at, id);
      const bin = await this.ensureDir(tx, p.TRASH, touched);
      const name = await this.freeNameIn(tx, bin.id, node.name);
      await tx.put({ ...node, parentId: bin.id, name, trashedFrom: at, rev: node.rev + 1 });
      touched.add(p.dirname(at)).add(p.TRASH).add(at);
      return p.join(p.TRASH, name);
    });
  }

  /** Put a trashed item back, recreating its folder if that has gone. Resolves to the final path. */
  restore(path: string, id?: string): Promise<string> {
    return this.write(path, async (tx, at, touched) => {
      const node = await this.need(tx, at, id);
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

  private async needVersion(tx: FsTx, file: NodeRecord, version: string): Promise<void> {
    if ((await tx.get(version))?.parentId !== versionsOf(file.id)) throw new FsError('ENOENT', file.name, 'This version is no longer kept');
  }

  /**
   * Remember what `node` holds before `next` replaces it. A file saved every few seconds gets one
   * entry a minute, unless most of it is about to go. History never makes a write fail.
   */
  private async keepVersion(tx: FsTx, node: NodeRecord, next: Uint8Array, { restoring, always = false }: { restoring?: string; always?: boolean } = {}): Promise<void> {
    if (!node.size || node.size > MAX_VERSION_SIZE) return;
    const parentId = versionsOf(node.id);
    const kept = (await tx.children(parentId)).sort((a, b) => a.modifiedAt - b.modifiedAt);
    const now = Date.now();
    const last = Math.max(0, ...kept.map((v) => v.createdAt));
    if (!restoring && !always && now - last < VERSION_INTERVAL && next.length >= node.size / 2) return;
    const old = await tx.readContent(node.id);
    if (!old || (old.length === next.length && old.every((byte, i) => byte === next[i]))) return;
    await this.thin(tx, kept, MAX_VERSIONS - 1, restoring);
    if ((await tx.getUsage()) + node.size > this.capacity) return;
    const id = crypto.randomUUID();
    await tx.put({ id, parentId, name: id, kind: 'file', size: old.length, mime: node.mime, createdAt: now, modifiedAt: node.modifiedAt, rev: node.rev });
    await tx.writeContent(id, old);
    await this.charge(tx, old.length, '');
  }

  /** Remove the least useful of these versions, oldest first in the list, until `room` are left. */
  private async thin(tx: FsTx, kept: NodeRecord[], room: number, spare?: string): Promise<void> {
    while (kept.length > room) {
      const [gone] = kept.splice(leastUseful(kept.map((v) => (v.id === spare ? NaN : v.modifiedAt)), Date.now()), 1);
      await this.charge(tx, -(await this.destroy(tx, gone!)), '');
    }
  }

  /** `next` is about to take the place of `old`. Its history goes on from what `old` held. */
  private async replace(tx: FsTx, old: NodeRecord, next: NodeRecord, dest: string): Promise<void> {
    if (!this.history) return this.charge(tx, -(await this.destroy(tx, old)), dest);
    const parentId = versionsOf(next.id);
    for (const v of await tx.children(versionsOf(old.id))) await tx.put({ ...v, parentId });
    if (old.size && old.size <= MAX_VERSION_SIZE) {
      const { trashedFrom: _none, ...rest } = old;
      await tx.put({ ...rest, parentId, name: old.id, createdAt: Date.now() });
    } else await this.charge(tx, -(await this.destroy(tx, old)), dest);
    await this.thin(tx, (await tx.children(parentId)).sort((a, b) => a.modifiedAt - b.modifiedAt), MAX_VERSIONS);
  }

  /** Drop a file's earlier versions. Resolves to the space they took. */
  private async forget(tx: FsTx, file: NodeRecord): Promise<number> {
    let freed = 0;
    for (const v of await tx.children(versionsOf(file.id))) {
      freed += v.size;
      await tx.deleteContent(v.id);
      await tx.delete(v.id);
    }
    return freed;
  }

  /** On a full disk earlier versions go first, oldest first. Resolves to the space they took. */
  private async makeRoom(tx: FsTx, bytes: number): Promise<number> {
    const all: NodeRecord[] = [];
    await this.eachFile(tx, async (file) => { all.push(...await tx.children(versionsOf(file.id))); });
    let freed = 0;
    for (const v of all.sort((a, b) => a.createdAt - b.createdAt)) {
      if (freed >= bytes) break;
      freed += v.size;
      await tx.deleteContent(v.id);
      await tx.delete(v.id);
    }
    return freed;
  }

  private async eachFile(tx: FsTx, run: (file: NodeRecord) => Promise<void>, dir = ROOT_ID): Promise<void> {
    for (const node of await tx.children(dir)) await (node.kind === 'file' ? run(node) : this.eachFile(tx, run, node.id));
  }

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
    this.stats.reads++;
    try {
      return await this.driver.transaction('readonly', (tx) => run(tx, at));
    } catch (error) {
      throw toFsError(error, at);
    }
  }

  private async write<T>(path: string, run: (tx: FsTx, at: string, touched: Set<string>) => Promise<T>): Promise<T> {
    const at = p.normalize(path);
    const touched = new Set<string>();
    this.stats.writes++;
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

  /** With `id`, only that very item will do, not another that has taken its place. */
  private async need(tx: FsTx, path: string, id?: string): Promise<NodeRecord> {
    const node = await this.find(tx, path);
    if (id && node?.id !== id) throw new FsError('ENOENT', '', `“${p.basename(path)}” is no longer where it was`);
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

  /** What is at `dest` already. Only a file may take the place of a file, and only with `overwrite`. */
  private async targetOf(tx: FsTx, source: NodeRecord, dest: string, overwrite = false): Promise<NodeRecord | undefined> {
    const target = await this.find(tx, dest);
    if (!target) return undefined;
    if (!overwrite) throw new FsError('EEXIST', dest);
    if (target.kind === 'directory') throw new FsError('EISDIR', dest);
    if (source.kind === 'directory') throw new FsError('ENOTDIR', dest);
    return target;
  }

  private async destroy(tx: FsTx, node: NodeRecord): Promise<number> {
    let freed = node.size;
    if (node.kind === 'directory') {
      for (const child of await tx.children(node.id)) freed += await this.destroy(tx, child);
    } else {
      freed += await this.forget(tx, node);
      await tx.deleteContent(node.id);
    }
    await tx.delete(node.id);
    return freed;
  }

  private async charge(tx: FsTx, delta: number, path: string): Promise<void> {
    if (!delta) return;
    let next = Math.max(0, (await tx.getUsage()) + delta);
    if (delta > 0 && next > this.capacity) next -= await this.makeRoom(tx, next - this.capacity);
    if (delta > 0 && next > this.capacity) throw new FsError('ENOSPC', path);
    await tx.setUsage(next);
  }

  private async freeNameIn(tx: FsTx, parentId: string, name: string): Promise<string> {
    let candidate = name;
    for (let n = 2; await tx.child(parentId, candidate); n++) candidate = p.numberedName(name, n);
    return candidate;
  }
}

/**
 * Which of these times to give up, given in order: the one closest to its neighbors for its age. That leaves
 * many recent versions and a few old ones, and always the first and the last.
 */
export function leastUseful(times: number[], now: number): number {
  let best = 0;
  let lowest = Infinity;
  for (let i = 1; i < times.length - 1; i++) {
    const gap = (times[i + 1]! - times[i - 1]!) / (now - times[i]! + 60_000);
    if (gap < lowest) [best, lowest] = [i, gap];
  }
  return best;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const compareEntries = (a: NodeRecord, b: NodeRecord): number =>
  a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === 'directory' ? -1 : 1;
