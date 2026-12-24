import { HOME, join, normalize } from '@/fs/path';
import type { VirtualFileSystem } from '@/fs/vfs';

interface Backup { format: 'nexo-os-backup'; version: 1; created: string; entries: ({ path: string; kind: 'directory' } | { path: string; kind: 'file'; data: string })[] }

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Everything under the home folder except the trash, as one JSON file. */
export async function exportHome(fs: VirtualFileSystem): Promise<Uint8Array> {
  const entries: Backup['entries'] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.list(dir)) {
      if (e.name === '.trash') continue;
      const path = e.path.slice(HOME.length + 1);
      if (e.kind === 'directory') { entries.push({ path, kind: 'directory' }); await walk(e.path); } else entries.push({ path, kind: 'file', data: toBase64(await fs.readBytes(e.path)) });
    }
  };
  await walk(HOME);
  const backup: Backup = { format: 'nexo-os-backup', version: 1, created: new Date().toISOString(), entries };
  return new TextEncoder().encode(JSON.stringify(backup));
}

/** Restore into the home folder. Existing files are kept; clashes are added under a new name. */
export async function importHome(fs: VirtualFileSystem, text: string): Promise<{ added: number; renamed: number }> {
  let backup: Backup;
  try { backup = JSON.parse(text) as Backup; } catch { throw new Error('This is not a NexoOS backup file.'); }
  if (backup?.format !== 'nexo-os-backup' || backup.version !== 1 || !Array.isArray(backup.entries)) throw new Error('This is not a NexoOS backup file.');
  const result = { added: 0, renamed: 0 };
  // Check every path before writing anything: a crafted backup must not escape the home folder.
  for (const e of backup.entries) {
    if (typeof e.path !== 'string' || normalize(`/${e.path}`) !== `/${e.path}` || e.path.split('/')[0] === '.trash') throw new Error('This backup contains an unsafe path.');
  }
  for (const e of backup.entries) {
    const path = join(HOME, e.path);
    if (e.kind === 'directory') { await fs.mkdir(path, { recursive: true }); continue; }
    const bytes = fromBase64(e.data);
    const existing = await fs.readBytes(path).catch(() => null);
    if (existing && existing.length === bytes.length && existing.every((b, i) => b === bytes[i])) continue;
    const slash = path.lastIndexOf('/');
    const dir = path.slice(0, slash);
    await fs.mkdir(dir, { recursive: true });
    const name = await fs.freeName(dir, path.slice(slash + 1));
    if (name !== path.slice(slash + 1)) result.renamed++;
    await fs.writeBytes(join(dir, name), bytes, { exclusive: true });
    result.added++;
  }
  return result;
}
