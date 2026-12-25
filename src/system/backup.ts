import { FsError } from '@/fs/errors';
import { HOME, TRASH, assertValidName, basename, isInside, join } from '@/fs/path';
import type { TreeEntry } from '@/fs/types';
import { MAX_FILE_SIZE, type VirtualFileSystem } from '@/fs/vfs';

interface Backup { format: 'nexo-os-backup'; version: 1; created: string; entries: ({ path: string; kind: 'directory' } | { path: string; kind: 'file'; data: string })[] }

/** A backup is one piece of text, and no browser is sure to handle more than half a gigabyte of that. */
const MAX_BACKUP = 375_000_000;

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
/** Null unless `text` is canonical base64, exactly as `btoa` writes it. */
const fromBase64 = (text: string): Uint8Array | null => {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
};

/** Everything under the home folder except the trash, as one JSON file. */
export async function exportHome(fs: VirtualFileSystem): Promise<Uint8Array> {
  const tree = await fs.tree(HOME, { skip: TRASH, limit: MAX_BACKUP }).catch((error: unknown) => {
    throw error instanceof FsError && error.code === 'EFBIG' ? new Error('Your files are too large for one backup, which can hold 375 MB. Download the largest ones from Files and move them to the trash, then try again.') : error;
  });
  const entries = tree.map(({ path, data }): Backup['entries'][number] => {
    const name = path.slice(HOME.length + 1);
    return data ? { path: name, kind: 'file', data: toBase64(data) } : { path: name, kind: 'directory' };
  });
  const backup: Backup = { format: 'nexo-os-backup', version: 1, created: new Date().toISOString(), entries };
  return new TextEncoder().encode(JSON.stringify(backup));
}

const NOT_A_BACKUP = 'This is not a NexoOS backup file.';
const damaged = (detail: string) => new Error(`This backup is damaged or unsafe, so nothing was restored. ${detail}`);

/**
 * Check and decode a whole backup without touching the disk. A backup is untrusted input: every
 * path segment must be a valid name below the home folder, and no two entries may collide.
 */
export function parseBackup(text: string, capacity: number): TreeEntry[] {
  let backup: { format?: unknown; version?: unknown; entries?: unknown } | null;
  try { backup = JSON.parse(text); } catch { throw new Error(NOT_A_BACKUP); }
  if (backup?.format !== 'nexo-os-backup' || backup.version !== 1 || !Array.isArray(backup.entries)) throw new Error(NOT_A_BACKUP);

  const out: TreeEntry[] = [];
  const kinds = new Map<string, unknown>();
  let total = 0;
  for (const [i, raw] of backup.entries.entries()) {
    const at = `Entry ${i + 1}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw damaged(`${at} is not a file or folder.`);
    const { path, kind, data } = raw as Record<string, unknown>;
    if (typeof path !== 'string') throw damaged(`${at} has no path.`);
    // Splitting the raw text, rather than normalizing it first, is what catches "", "a//b" and "..".
    try { path.split('/').forEach(assertValidName); } catch { throw damaged(`${at} has an unsafe path.`); }
    const target = join(HOME, path);
    if (!isInside(target, HOME) || target === TRASH || isInside(target, TRASH)) throw damaged(`${at} has an unsafe path.`);
    if (kinds.has(target)) throw damaged(`“${path}” appears twice.`);
    kinds.set(target, kind);
    if (kind === 'directory') { out.push({ path: target, data: null }); continue; }
    if (kind !== 'file') throw damaged(`“${path}” is neither a file nor a folder.`);
    if (typeof data !== 'string') throw damaged(`“${path}” has no contents.`);
    // Measured before decoding, so an oversized file is refused without being unpacked.
    const size = Math.floor(data.length / 4) * 3 - (/={0,2}$/.exec(data)?.[0].length ?? 0);
    if (size > MAX_FILE_SIZE) throw new FsError('EFBIG', basename(path), 'Files are limited to 64 MB, so nothing was restored.');
    total += size;
    if (total > capacity) throw new FsError('ENOSPC', '', 'This backup is larger than the virtual disk, so nothing was restored.');
    const bytes = fromBase64(data);
    if (!bytes) throw damaged(`“${path}” has unreadable contents.`);
    out.push({ path: target, data: bytes });
  }
  for (const { path } of out) {
    for (let cut = path.lastIndexOf('/'); cut > HOME.length; cut = path.lastIndexOf('/', cut - 1)) {
      if (kinds.get(path.slice(0, cut)) === 'file') throw damaged(`“${path.slice(HOME.length + 1)}” is inside a file.`);
    }
  }
  return out;
}

/** Restore into the home folder, all or nothing. Existing files are kept; clashes get a new name. */
export async function importHome(fs: VirtualFileSystem, text: string): Promise<{ added: number; renamed: number }> {
  return fs.plant(parseBackup(text, fs.capacity));
}
