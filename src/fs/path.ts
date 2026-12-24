import { FsError } from './errors';

export const HOME = '/home/nexo';
export const TRASH = `${HOME}/.trash`;
export const DESKTOP = `${HOME}/Desktop`;
export const MAX_NAME_BYTES = 255;

/** Collapse `.`, `..` and duplicate slashes into a canonical absolute path. */
export function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return '/' + out.join('/');
}

/** Resolve user input (relative, absolute or `~`) against a working directory. */
export function resolve(cwd: string, input: string, home = HOME): string {
  if (input === '~') return home;
  if (input.startsWith('~/')) return normalize(home + input.slice(1));
  if (input.startsWith('/')) return normalize(input);
  return normalize(`${cwd}/${input}`);
}

export const segments = (path: string): string[] => normalize(path).split('/').filter(Boolean);
export const join = (...parts: string[]): string => normalize(parts.join('/'));
export const basename = (path: string): string => segments(path).at(-1) ?? '';
export const dirname = (path: string): string => '/' + segments(path).slice(0, -1).join('/');

/** Extension including the dot, lower-cased. Dotfiles such as `.profile` have none. */
export function extname(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export const isInside = (path: string, ancestor: string): boolean =>
  ancestor === '/' ? path !== '/' : path.startsWith(ancestor + '/');

export function displayPath(path: string, home = HOME): string {
  if (path === home) return '~';
  return isInside(path, home) ? '~' + path.slice(home.length) : path;
}

const hasControlCharacter = (name: string) => [...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** Throws when `name` cannot be used as a single path component. */
export function assertValidName(name: string): void {
  if (!name.trim()) throw new FsError('EINVAL', name, 'Name cannot be empty');
  if (name === '.' || name === '..') throw new FsError('EINVAL', name, 'This name is reserved');
  if (name.includes('/')) throw new FsError('EINVAL', name, 'Names cannot contain “/”');
  if (hasControlCharacter(name)) throw new FsError('EINVAL', '', 'Names cannot contain control characters');
  if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) throw new FsError('ENAMETOOLONG', name.slice(0, 24) + '…');
}

/** "report.txt" → "report (2).txt" */
export function numberedName(name: string, n: number): string {
  const ext = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')) : '';
  const stem = ext ? name.slice(0, -ext.length) : name;
  return `${stem} (${n})${ext}`;
}
