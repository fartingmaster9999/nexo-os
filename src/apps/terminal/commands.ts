import { FsError } from '@/fs/errors';
import { basename, displayPath, join, resolve } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import type { FileVersion, VirtualFileSystem } from '@/fs/vfs';
import { formatBytes } from '@/lib/format';
import type { ShellIo } from './backend';
import { globToRegExp } from './parse';

export const ansi = {
  blue: (s: string) => `\x1b[1;34m${s}\x1b[0m`, cyan: (s: string) => `\x1b[36m${s}\x1b[0m`, bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[90m${s}\x1b[0m`, red: (s: string) => `\x1b[31m${s}\x1b[0m`, green: (s: string) => `\x1b[1;32m${s}\x1b[0m`,
};

export interface Context {
  fs: VirtualFileSystem;
  cwd: string;
  setCwd(path: string): void;
  env: Map<string, string>;
  history: string[];
  script(text: string, args: string[], name: string): Promise<number>;
  stdin: string | null;
  /** True when output goes to the screen, so color and columns make sense. */
  tty: boolean;
  out(text: string): void;
  err(text: string): void;
  io: ShellIo;
}

export interface CommandSpec {
  usage: string;
  help: string;
  group: 'Files' | 'Text' | 'Shell' | 'System';
  run(args: string[], ctx: Context): Promise<number | void> | number | void;
}

/** Wrong usage: message goes to stderr and the command exits with status 2. */
export class UsageError extends Error {}

function flags(args: string[], allowed: string): { on: Set<string>; rest: string[] } {
  const on = new Set<string>();
  const rest: string[] = [];
  let literal = false;
  for (const arg of args) {
    if (!literal && arg === '--') literal = true;
    else if (!literal && /^-[^-]/.test(arg)) {
      for (const letter of arg.slice(1)) {
        if (!allowed.includes(letter)) throw new UsageError(`unknown option -${letter}`);
        on.add(letter);
      }
    } else if (!literal && arg.startsWith('--')) throw new UsageError(`unknown option ${arg}`);
    else rest.push(arg);
  }
  return { on, rest };
}

const need = (args: string[], count: number, what: string) => {
  if (args.length < count) throw new UsageError(`missing ${what}`);
};

/** Run for each path, reporting failures individually like coreutils does. */
async function each(paths: string[], ctx: Context, name: string, fn: (path: string, given: string) => Promise<void>): Promise<number> {
  let status = 0;
  for (const given of paths) {
    try {
      await fn(resolve(ctx.cwd, given), given);
    } catch (error) {
      if (!(error instanceof FsError)) throw error;
      ctx.err(`${name}: ${given}: ${error.reason}`);
      status = 1;
    }
  }
  return status;
}

/** Text from the named files, or from the pipe when none are given. */
async function input(files: string[], ctx: Context): Promise<string> {
  if (!files.length) {
    if (ctx.stdin === null) throw new UsageError('missing file name, or pipe something in');
    return ctx.stdin;
  }
  let text = '';
  for (const file of files) text += file === '-' ? (ctx.stdin ?? '') : await ctx.fs.readText(resolve(ctx.cwd, file));
  return text;
}

const lines = (text: string): string[] => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));
const isDir = async (ctx: Context, path: string) => ctx.fs.stat(path).then((s) => s.kind === 'directory', () => false);
const paint = (e: FsEntry, ctx: Context) => (ctx.tty && e.kind === 'directory' ? ansi.blue(e.name) : e.name);

function columns(entries: FsEntry[], ctx: Context): string {
  const width = Math.max(...entries.map((e) => e.name.length)) + 2;
  const perRow = Math.max(1, Math.floor(ctx.io.columns / width));
  const rows = Math.ceil(entries.length / perRow);
  return Array.from({ length: rows }, (_, r) =>
    entries.filter((_e, i) => i % rows === r).map((e) => paint(e, ctx) + ' '.repeat(width - e.name.length)).join('').trimEnd()).join('\n');
}

const stamp = (ms: number) => {
  const d = new Date(ms);
  return `${d.toLocaleString('en', { month: 'short' })} ${String(d.getDate()).padStart(2)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** `cp` and `mv` share target rules: many sources need an existing folder. */
async function place(name: 'cp' | 'mv', args: string[], ctx: Context): Promise<number> {
  const { on, rest } = flags(args, name === 'cp' ? 'rRnf' : 'nf');
  need(rest, 2, rest.length ? 'destination' : 'source and destination');
  const given = rest.pop()!;
  const dest = resolve(ctx.cwd, given);
  const into = await isDir(ctx, dest);
  if (!into && (rest.length > 1 || given.endsWith('/'))) throw new FsError('ENOTDIR', given);
  return each(rest, ctx, name, async (src) => {
    const target = into ? join(dest, basename(src)) : dest;
    if (on.has('n') && (await ctx.fs.exists(target))) return;
    if (name === 'mv') return ctx.fs.move(src, target, { overwrite: true });
    if ((await isDir(ctx, src)) && !on.has('r') && !on.has('R')) throw new FsError('EISDIR', src, 'Is a directory (use -r to copy folders)');
    return ctx.fs.copy(src, target, { overwrite: true });
  });
}

async function slice(name: 'head' | 'tail', args: string[], ctx: Context): Promise<void> {
  let count = 10;
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const short = /^-n?(\d+)$/.exec(arg);
    if (short) count = Number(short[1]);
    else if (arg === '-n') {
      count = Number(args[++i]);
      if (!Number.isInteger(count) || count < 0) throw new UsageError('-n needs a whole number');
    } else if (arg.startsWith('-') && arg !== '-') throw new UsageError(`unknown option ${arg}`);
    else files.push(arg);
  }
  const all = lines(await input(files, ctx));
  const picked = name === 'head' ? all.slice(0, count) : count ? all.slice(-count) : [];
  if (picked.length) ctx.out(picked.join('\n') + '\n');
}

const version = (list: FileVersion[], given: string): FileVersion => {
  const found = list[Number(given) - 1];
  if (!found) throw new UsageError(`no version ${given}. "versions" lists them`);
  return found;
};

/** Characters named by a set such as "a-z_". */
const range = (set: string): string[] => [...set.replace(/(.)-(.)/gsu, (_, from: string, to: string) => {
  let out = '';
  for (let c = from.codePointAt(0)!; c <= Math.min(to.codePointAt(0)!, from.codePointAt(0)! + 1000); c++) out += String.fromCodePoint(c);
  return out;
})];

/** Lines removed and added between two texts, from their longest common subsequence. */
export function diff(a: string[], b: string[]): ['-' | '+', string][] {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const [n, m] = [endA - start, endB - start];
  if (n * m > 4_000_000) throw new UsageError('these files differ in too many places to compare here');
  const longest = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) longest[i]![j] = a[start + i] === b[start + j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
  const out: ['-' | '+', string][] = [];
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && a[start + i] === b[start + j]) { i++; j++; } else if (i < n && (j === m || longest[i + 1]![j]! >= longest[i]![j + 1]!)) out.push(['-', a[start + i++]!]);
    else out.push(['+', b[start + j++]!]);
  }
  return out;
}

export const COMMANDS: Record<string, CommandSpec> = {
  ls: {
    usage: 'ls [-la1h] [path...]', help: 'List folder contents', group: 'Files',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'la1h');
      const targets = rest.length ? rest : ['.'];
      const blocks: string[] = [];
      const show = (entries: FsEntry[]): string => {
        if (!entries.length) return '';
        if (on.has('l')) {
          const size = (e: FsEntry) => (e.kind === 'directory' ? '-' : on.has('h') ? formatBytes(e.size) : String(e.size));
          const width = Math.max(...entries.map((e) => size(e).length));
          return entries.map((e) => `${e.kind === 'directory' ? 'd' : '-'}  ${size(e).padStart(width)}  ${stamp(e.modifiedAt)}  ${paint(e, ctx)}`).join('\n');
        }
        return ctx.tty && !on.has('1') ? columns(entries, ctx) : entries.map((e) => e.name).join('\n');
      };
      const status = await each(targets, ctx, 'ls', async (path, given) => {
        const stat = await ctx.fs.stat(path);
        if (stat.kind === 'file') return void blocks.push(show([{ ...stat, name: given }]));
        const entries = (await ctx.fs.list(path)).filter((e) => on.has('a') || !e.name.startsWith('.'));
        blocks.push((targets.length > 1 ? `${given}:\n` : '') + show(entries));
      });
      const text = blocks.filter(Boolean).join(targets.length > 1 ? '\n\n' : '\n');
      if (text) ctx.out(text + '\n');
      return status;
    },
  },
  cd: {
    usage: 'cd [folder]', help: 'Change folder. "cd -" goes back', group: 'Files',
    async run(args, ctx) {
      if (args.length > 1) throw new UsageError('too many arguments');
      const back = args[0] === '-';
      const target = back ? (ctx.env.get('OLDPWD') ?? ctx.cwd) : resolve(ctx.cwd, args[0] ?? '~');
      if ((await ctx.fs.stat(target)).kind !== 'directory') throw new FsError('ENOTDIR', args[0] ?? '');
      ctx.setCwd(target);
      if (back) ctx.out(target + '\n');
    },
  },
  pwd: { usage: 'pwd', help: 'Print the current folder', group: 'Files', run: (_a, ctx) => ctx.out(ctx.cwd + '\n') },
  mkdir: {
    usage: 'mkdir [-p] folder...', help: 'Create folders', group: 'Files',
    run(args, ctx) {
      const { on, rest } = flags(args, 'p');
      need(rest, 1, 'folder name');
      return each(rest, ctx, 'mkdir', (path) => ctx.fs.mkdir(path, { recursive: on.has('p') }));
    },
  },
  rmdir: {
    usage: 'rmdir folder...', help: 'Remove empty folders', group: 'Files',
    run(args, ctx) {
      need(args, 1, 'folder name');
      return each(args, ctx, 'rmdir', async (path) => {
        if ((await ctx.fs.stat(path)).kind !== 'directory') throw new FsError('ENOTDIR', path);
        await ctx.fs.remove(path);
      });
    },
  },
  touch: {
    usage: 'touch file...', help: 'Create empty files, or update their time', group: 'Files',
    run(args, ctx) {
      need(args, 1, 'file name');
      return each(args, ctx, 'touch', (path) => ctx.fs.touch(path));
    },
  },
  rm: {
    usage: 'rm [-rf] path...', help: 'Delete permanently, bypassing the trash', group: 'Files',
    run(args, ctx) {
      const { on, rest } = flags(args, 'rRf');
      need(rest, on.has('f') ? 0 : 1, 'file name');
      return each(rest, ctx, 'rm', async (path) => {
        if (on.has('f') && !(await ctx.fs.exists(path))) return;
        const recursive = on.has('r') || on.has('R');
        if (!recursive && (await isDir(ctx, path))) throw new FsError('EISDIR', path, 'Is a directory (use -r to delete folders)');
        await ctx.fs.remove(path, { recursive });
      });
    },
  },
  cp: { usage: 'cp [-rn] source... target', help: 'Copy files and folders', group: 'Files', run: (a, ctx) => place('cp', a, ctx) },
  mv: { usage: 'mv [-n] source... target', help: 'Move or rename', group: 'Files', run: (a, ctx) => place('mv', a, ctx) },
  trash: {
    usage: 'trash path...', help: 'Move to the trash, where it can be restored', group: 'Files',
    run(args, ctx) {
      need(args, 1, 'path');
      return each(args, ctx, 'trash', async (path) => void (await ctx.fs.trash(path)));
    },
  },
  versions: {
    usage: 'versions file [number]', help: 'List earlier versions of a file, or print one', group: 'Files',
    async run(args, ctx) {
      need(args, 1, 'file name');
      const path = resolve(ctx.cwd, args[0]!);
      const list = await ctx.fs.versions(path);
      if (args[1]) return ctx.out(new TextDecoder().decode(await ctx.fs.readVersion(path, version(list, args[1]).id)));
      if (!list.length) return ctx.out('No earlier versions are kept of this file\n');
      ctx.out(list.map((v, i) => `${ansi.cyan(String(i + 1).padStart(3))}  ${stamp(v.modifiedAt)}  ${formatBytes(v.size)}`).join('\n') + '\n');
    },
  },
  restore: {
    usage: 'restore file number', help: 'Bring back a version listed by "versions"', group: 'Files',
    async run(args, ctx) {
      need(args, 2, 'file name and version number');
      const path = resolve(ctx.cwd, args[0]!);
      await ctx.fs.restoreVersion(path, version(await ctx.fs.versions(path), args[1]!).id);
    },
  },
  diff: {
    usage: 'diff old new', help: 'Show the lines that differ between two files', group: 'Text',
    async run(args, ctx) {
      need(args, 2, 'two file names');
      const [a, b] = await Promise.all(args.slice(0, 2).map(async (f) => lines(await ctx.fs.readText(resolve(ctx.cwd, f)))));
      const changes = diff(a!, b!);
      for (const [mark, text] of changes) ctx.out(`${ctx.tty ? (mark === '-' ? ansi.red : (s: string) => `\x1b[32m${s}\x1b[0m`)(`${mark} ${text}`) : `${mark} ${text}`}\n`);
      return changes.length ? 1 : 0;
    },
  },
  find: {
    usage: 'find [folder] [-name pattern]', help: 'Walk a folder tree', group: 'Files',
    async run(args, ctx) {
      const at = args.indexOf('-name');
      const pattern = at >= 0 ? args[at + 1] : undefined;
      if (at >= 0 && !pattern) throw new UsageError('-name needs a pattern');
      const test = pattern ? globToRegExp(pattern) : null;
      const start = (at === 0 ? undefined : args[0]) ?? '.';
      const walk = async (path: string, shown: string): Promise<void> => {
        ctx.io.signal.throwIfAborted();
        if (!test || test.test(basename(path))) ctx.out(shown + '\n');
        if (await isDir(ctx, path)) for (const e of await ctx.fs.list(path)) await walk(e.path, `${shown.replace(/\/$/, '')}/${e.name}`);
      };
      const root = resolve(ctx.cwd, start);
      await ctx.fs.stat(root);
      await walk(root, start);
    },
  },
  tree: {
    usage: 'tree [folder]', help: 'Draw a folder tree', group: 'Files',
    async run(args, ctx) {
      const root = resolve(ctx.cwd, args[0] ?? '.');
      const count = { dirs: 0, files: 0 };
      const walk = async (path: string, indent: string): Promise<void> => {
        const entries = (await ctx.fs.list(path)).filter((e) => !e.name.startsWith('.'));
        for (const [i, e] of entries.entries()) {
          const last = i === entries.length - 1;
          ctx.out(`${ansi.dim(indent + (last ? '└── ' : '├── '))}${paint(e, ctx)}\n`);
          if (e.kind === 'directory') { count.dirs++; await walk(e.path, indent + (last ? '    ' : '│   ')); } else count.files++;
        }
      };
      ctx.out(`${ansi.blue(args[0] ?? '.')}\n`);
      await walk(root, '');
      ctx.out(`\n${count.dirs} folders, ${count.files} files\n`);
    },
  },
  stat: {
    usage: 'stat path...', help: 'Show file details', group: 'Files',
    run(args, ctx) {
      need(args, 1, 'path');
      return each(args, ctx, 'stat', async (path) => {
        const s = await ctx.fs.stat(path);
        ctx.out(`    Path: ${s.path}\n    Kind: ${s.kind}${s.mime ? ` (${s.mime})` : ''}\n    Size: ${s.size} bytes\n Created: ${new Date(s.createdAt).toLocaleString()}\nModified: ${new Date(s.modifiedAt).toLocaleString()}\n`);
      });
    },
  },
  du: {
    usage: 'du [path...]', help: 'Measure files and folders', group: 'Files',
    run: (args, ctx) => each(args.length ? args : ['.'], ctx, 'du', async (path, given) => ctx.out(`${formatBytes((await ctx.fs.measure(path)).bytes).padEnd(9)} ${given}\n`)),
  },
  df: {
    usage: 'df', help: 'Show virtual disk usage', group: 'System',
    async run(_args, ctx) {
      const { used, capacity } = await ctx.fs.usage();
      ctx.out(`Filesystem    Size      Used      Use%\nnexo-vfs      ${formatBytes(capacity).padEnd(9)} ${formatBytes(used).padEnd(9)} ${((used / capacity) * 100).toFixed(1)}%\n`);
    },
  },
  open: {
    usage: 'open path-or-app', help: 'Open a file, folder or app on the desktop', group: 'System',
    async run(args, ctx) {
      need(args, 1, 'path or app name');
      const path = resolve(ctx.cwd, args[0]!);
      if (await ctx.fs.exists(path)) ctx.io.openPath(path);
      else if (!ctx.io.launch(args[0]!)) throw new FsError('ENOENT', args[0]!, 'No such file, folder or app');
    },
  },

  cat: {
    usage: 'cat [file...]', help: 'Print file contents', group: 'Text',
    async run(args, ctx) {
      if (!args.length) return void ctx.out(await input([], ctx));
      return each(args, ctx, 'cat', async (path) => ctx.out(await ctx.fs.readText(path)));
    },
  },
  echo: {
    usage: 'echo [-n] text...', help: 'Print text', group: 'Text',
    run(args, ctx) {
      const bare = args[0] === '-n';
      ctx.out((bare ? args.slice(1) : args).join(' ') + (bare ? '' : '\n'));
    },
  },
  head: { usage: 'head [-n count] [file...]', help: 'First lines', group: 'Text', run: (a, ctx) => slice('head', a, ctx) },
  tail: { usage: 'tail [-n count] [file...]', help: 'Last lines', group: 'Text', run: (a, ctx) => slice('tail', a, ctx) },
  wc: {
    usage: 'wc [-lwc] [file...]', help: 'Count lines, words and bytes', group: 'Text',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'lwc');
      const text = await input(rest, ctx);
      const counts: [string, number][] = [['l', text.split('\n').length - 1], ['w', text.split(/\s+/).filter(Boolean).length], ['c', new TextEncoder().encode(text).length]];
      ctx.out(counts.filter(([k]) => !on.size || on.has(k)).map(([, n]) => n).join(' ') + '\n');
    },
  },
  grep: {
    usage: 'grep [-inv] text [file...]', help: 'Find lines containing text (not a regex)', group: 'Text',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'inv');
      need(rest, 1, 'search text');
      const [needle, ...files] = rest as [string, ...string[]];
      const fold = (s: string) => (on.has('i') ? s.toLowerCase() : s);
      const want = fold(needle);
      let found = false;
      const scan = (text: string, label: string) => lines(text).forEach((line, i) => {
        if (fold(line).includes(want) === on.has('v')) return;
        found = true;
        let shown = line;
        if (ctx.tty && !on.has('v') && want) {
          const hit = fold(line).indexOf(want);
          shown = line.slice(0, hit) + `\x1b[1;31m${line.slice(hit, hit + want.length)}\x1b[0m` + line.slice(hit + want.length);
        }
        ctx.out(`${label}${on.has('n') ? `${i + 1}:` : ''}${shown}\n`);
      });
      if (!files.length) scan(await input([], ctx), '');
      const failed = await each(files, ctx, 'grep', async (path, given) => scan(await ctx.fs.readText(path), files.length > 1 ? `${given}:` : ''));
      return failed || (found ? 0 : 1);
    },
  },
  sort: {
    usage: 'sort [-rnu] [file...]', help: 'Sort lines', group: 'Text',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'rnu');
      let all = lines(await input(rest, ctx)).sort(on.has('n') ? (a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0) : undefined);
      if (on.has('u')) all = [...new Set(all)];
      if (on.has('r')) all.reverse();
      if (all.length) ctx.out(all.join('\n') + '\n');
    },
  },

  uniq: {
    usage: 'uniq [-cd] [file...]', help: 'Drop repeated lines that follow each other', group: 'Text',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'cd');
      const runs: [string, number][] = [];
      for (const line of lines(await input(rest, ctx))) {
        const last = runs.at(-1);
        if (last?.[0] === line) last[1]++;
        else runs.push([line, 1]);
      }
      for (const [line, count] of runs) if (!on.has('d') || count > 1) ctx.out(`${on.has('c') ? `${String(count).padStart(5)} ` : ''}${line}\n`);
    },
  },
  cut: {
    usage: 'cut [-d character] -f numbers [file...]', help: 'Pick columns, such as -d , -f 1,3', group: 'Text',
    async run(args, ctx) {
      let [by, fields] = ['\t', ''];
      const files: string[] = [];
      for (let i = 0; i < args.length; i++) {
        const m = /^-([df])(.*)$/s.exec(args[i]!);
        if (!m) files.push(args[i]!);
        else if (m[1] === 'd') by = m[2] || (args[++i] ?? '');
        else fields = m[2] || (args[++i] ?? '');
      }
      if (!/^\d+(,\d+)*$/.test(fields)) throw new UsageError('-f needs column numbers, such as 1,3');
      if (by.length !== 1) throw new UsageError('-d needs one character');
      const wanted = fields.split(',').map((n) => Number(n) - 1);
      for (const line of lines(await input(files, ctx))) {
        const parts = line.split(by);
        ctx.out(`${parts.length === 1 ? line : wanted.filter((n) => n in parts).map((n) => parts[n]).join(by)}\n`);
      }
    },
  },
  tr: {
    usage: 'tr [-d] from [to]', help: 'Replace or delete characters, such as a-z A-Z', group: 'Text',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'd');
      need(rest, on.has('d') ? 1 : 2, 'characters');
      const from = range(rest[0]!), to = range(rest[1] ?? '');
      const text = await input([], ctx);
      ctx.out([...text].map((c) => { const i = from.lastIndexOf(c); return i < 0 ? c : on.has('d') ? '' : (to[Math.min(i, to.length - 1)] ?? ''); }).join(''));
    },
  },
  tee: {
    usage: 'tee [-a] file...', help: 'Write to files and pass the text on', group: 'Text',
    async run(args, ctx) {
      const { on, rest } = flags(args, 'a');
      const text = await input([], ctx);
      const status = await each(rest, ctx, 'tee', (path) => ctx.fs.writeText(path, text, { append: on.has('a') }));
      ctx.out(text);
      return status;
    },
  },
  seq: {
    usage: 'seq [first] last', help: 'Count', group: 'Text',
    run(args, ctx) {
      const [first, last] = (args.length > 1 ? args : ['1', ...args]).map(Number);
      if (!Number.isInteger(first) || !Number.isInteger(last)) throw new UsageError('needs whole numbers');
      if (last! - first! >= 100_000) throw new UsageError('that is more than 100,000 lines');
      let out = '';
      for (let i = first!; i <= last!; i++) out += `${i}\n`;
      ctx.out(out);
    },
  },

  help: {
    usage: 'help [command]', help: 'Show this list, or details for one command', group: 'Shell',
    run(args, ctx) {
      if (args[0]) {
        const spec = Object.hasOwn(COMMANDS, args[0]) ? COMMANDS[args[0]] : undefined;
        if (!spec) throw new UsageError(`no such command: ${args[0]}`);
        return ctx.out(`${spec.help}\nUsage: ${spec.usage}\n`);
      }
      const text = (['Files', 'Text', 'Shell', 'System'] as const).map((group) =>
        `${ansi.bold(group)}\n` + Object.entries(COMMANDS).filter(([, c]) => c.group === group).map(([name, c]) => `  ${ansi.cyan(name.padEnd(9))} ${c.help}`).join('\n')).join('\n\n');
      ctx.out(`${text}\n\nAlso: pipes |, redirects > >> <, && || ;, globs * ? and $VARIABLES.\nKeys: Tab completes, ↑ recalls, Ctrl+R searches earlier commands.\n${ansi.dim('This is a simulated shell on your NexoOS files. It cannot run real programs.')}\n`);
    },
  },
  clear: { usage: 'clear', help: 'Clear the screen', group: 'Shell', run: (_a, ctx) => ctx.io.clear() },
  history: { usage: 'history', help: 'Show previous commands', group: 'Shell', run: (_a, ctx) => ctx.out(ctx.history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join('\n') + '\n') },
  env: { usage: 'env', help: 'Show variables', group: 'Shell', run: (_a, ctx) => ctx.out([...ctx.env].map(([k, v]) => `${k}=${v}`).join('\n') + '\n') },
  export: {
    usage: 'export NAME=value', help: 'Set a variable', group: 'Shell',
    run(args, ctx) {
      need(args, 1, 'NAME=value');
      for (const arg of args) {
        const match = /^([A-Za-z_]\w*)=(.*)$/s.exec(arg);
        if (!match) throw new UsageError(`not a valid assignment: ${arg}`);
        ctx.env.set(match[1]!, match[2]!);
      }
    },
  },
  sh: {
    usage: 'sh file [arguments...]', help: 'Run the commands in a file, with $1, $2… as its arguments', group: 'Shell',
    async run(args, ctx) {
      need(args, 1, 'file name');
      return ctx.script(await ctx.fs.readText(resolve(ctx.cwd, args[0]!)), args.slice(1), args[0]!);
    },
  },
  which: {
    usage: 'which command...', help: 'Say whether a command exists', group: 'Shell',
    run(args, ctx) {
      need(args, 1, 'command name');
      let status = 0;
      for (const name of args) {
        if (Object.hasOwn(COMMANDS, name)) ctx.out(`${name}: built into nexosh\n`);
        else { ctx.err(`which: no ${name}`); status = 1; }
      }
      return status;
    },
  },
  sleep: {
    usage: 'sleep seconds', help: 'Wait', group: 'Shell',
    async run(args, ctx) {
      const seconds = Number(args[0]);
      if (!args[0] || !(seconds >= 0 && seconds <= 3600)) throw new UsageError('needs a number of seconds, up to 3600');
      const { signal } = ctx.io;
      signal.throwIfAborted();
      await new Promise<void>((done, stop) => {
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); done(); }, seconds * 1000);
        const abort = () => { clearTimeout(timer); stop(signal.reason as Error); };
        signal.addEventListener('abort', abort, { once: true });
      });
    },
  },
  true: { usage: 'true', help: 'Succeed', group: 'Shell', run: () => 0 },
  false: { usage: 'false', help: 'Fail', group: 'Shell', run: () => 1 },
  exit: { usage: 'exit', help: 'Close this terminal', group: 'Shell', run: (_a, ctx) => ctx.io.exit() },

  nexo: {
    usage: 'nexo [action] [name=value...]', help: 'Control the desktop: windows, settings, timers, routines', group: 'System',
    async run(args, ctx) {
      const { desktop } = ctx.io;
      if (!desktop) throw new UsageError('there is no desktop here');
      const all = desktop.actions();
      const [name, ...given] = args;
      if (!name) {
        const width = Math.max(...all.map((a) => a.name.length)) + 2;
        ctx.out(all.map((a) => `${ctx.tty ? ansi.cyan(a.name.padEnd(width)) : a.name.padEnd(width)}${a.description}`).join('\n') + '\n');
        if (ctx.tty) ctx.out(ansi.dim('\nTry: nexo window.tile zone=left    or: nexo help timer.start\n'));
        return 0;
      }
      const find = (id: string) => {
        const action = all.find((a) => a.name === id);
        if (!action) throw new UsageError(`no action called ${id}`);
        return action;
      };
      if (name === 'help') {
        need(given, 1, 'action name');
        const { description, input_schema: { properties, required } } = find(given[0]!);
        const rows = Object.entries(properties).map(([key, p]) => `  ${key}${required.includes(key) ? '' : ' (optional)'}: ${p.description}${p.enum ? `. One of ${p.enum.join(', ')}` : ''}`);
        return ctx.out(`${description}\n${rows.join('\n')}${rows.length ? '\n' : ''}`);
      }
      const { properties } = find(name).input_schema;
      const values: Record<string, string | number | boolean> = {};
      for (const arg of given) {
        const at = arg.indexOf('=');
        if (at < 1) throw new UsageError(`expected name=value, not ${arg}`);
        const key = arg.slice(0, at), text = arg.slice(at + 1);
        const type = Object.hasOwn(properties, key) ? properties[key]!.type : '';
        // Paths may be given the way every other command takes them.
        // An empty one is a mistake, such as a variable that is not set, and must not become this folder.
        if (!text) throw new UsageError(`${key} is empty`);
        values[key] = type === 'number' || type === 'integer' ? Number(text) : type === 'boolean' && /^(on|yes|true|1|off|no|false|0)$/i.test(text) ? /^(on|yes|true|1)$/i.test(text) : key === 'path' || key === 'folder' ? resolve(ctx.cwd, text) : text;
      }
      const { ok, text } = await desktop.perform(name, values);
      if (ok) ctx.out(`${text}\n`);
      else ctx.err(`nexo: ${text}`);
      return ok ? 0 : 1;
    },
  },
  date: { usage: 'date', help: 'Show the date and time', group: 'System', run: (_a, ctx) => ctx.out(new Date().toString() + '\n') },
  whoami: { usage: 'whoami', help: 'Show the current user', group: 'System', run: (_a, ctx) => ctx.out(`${ctx.env.get('USER')}\n`) },
  uname: { usage: 'uname', help: 'Show what this system is', group: 'System', run: (_a, ctx) => ctx.out(`NexoOS ${__NEXO_VERSION__} (browser-native, simulated shell, no kernel)\n`) },
  fetch: {
    usage: 'fetch', help: 'System summary', group: 'System',
    async run(_args, ctx) {
      const { used, capacity } = await ctx.fs.usage();
      const art = ['▟▌    ▐█▌', '██▙   ▐█▌', '██▜▙  ▐█▌', '██ ▜▙ ▐█▌', '██  ▜▙▐█▌', '██   ▜██▌', '██    ▜█▘'];
      const info: [string, string][] = [
        ['', ansi.bold(`${ctx.env.get('USER')}@nexo`)], ['OS', `NexoOS ${__NEXO_VERSION__}`], ['Host', 'Your browser'], ['Shell', 'nexosh (simulated)'],
        ['Storage', ctx.fs.driver.persistent ? 'IndexedDB' : 'Memory only'], ['Disk', `${formatBytes(used)} / ${formatBytes(capacity)}`], ['Folder', displayPath(ctx.cwd)],
      ];
      ctx.out('\n' + art.map((row, i) => `  ${ansi.blue(row)}   ${info[i]![0] ? `${ansi.cyan(info[i]![0].padEnd(8))} ` : ''}${info[i]![1]}`).join('\n') + '\n\n');
    },
  },
};

