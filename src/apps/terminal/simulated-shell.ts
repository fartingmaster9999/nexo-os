import { FsError, errorText } from '@/fs/errors';
import { HOME, displayPath, resolve } from '@/fs/path';
import type { VirtualFileSystem } from '@/fs/vfs';
import type { Completion, ShellBackend, ShellIo } from './backend';
import { COMMANDS, UsageError, ansi, type Context } from './commands';
import { ShellSyntaxError, globToRegExp, parse, type Command, type Word } from './parse';

const HISTORY_LIMIT = 500;
/** How deep scripts may run other scripts. */
const MAX_DEPTH = 8;

/** A small shell written in TypeScript. It interprets commands itself; nothing is ever executed. */
export class SimulatedShell implements ShellBackend {
  readonly label = 'Simulated shell';
  private depth = 0;
  private cwd: string;
  private status = 0;
  private readonly env = new Map([['HOME', HOME], ['USER', 'nexo'], ['SHELL', 'nexosh'], ['TERM', 'xterm-256color']]);

  constructor(private readonly fs: VirtualFileSystem, cwd = HOME, private readonly onCwd: (path: string) => void = () => undefined, readonly history: string[] = []) {
    this.cwd = cwd;
    this.env.set('PWD', cwd);
  }

  prompt(): string {
    return `${ansi.green('nexo')}${ansi.dim(':')}${ansi.blue(displayPath(this.cwd))}${this.status ? ansi.red(' ✗') : ''} $ `;
  }

  async run(line: string, io: ShellIo): Promise<number> {
    const text = line.trim();
    if (!text) return this.status;
    if (this.history.at(-1) !== text) this.history.push(text);
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    return this.line(text, io);
  }

  private async line(text: string, io: ShellIo): Promise<number> {
    try {
      let skip = false;
      for (const step of parse(text)) {
        if (!skip) this.status = await this.pipeline(step.pipeline, io);
        // `a && b || c`: a skipped step keeps the last status for the next connector to judge.
        skip = step.after === '&&' ? this.status !== 0 : step.after === '||' ? this.status === 0 : false;
        io.signal.throwIfAborted();
      }
    } catch (error) {
      if (io.signal.aborted) return (this.status = 130);
      io.write(`${ansi.red('nexosh:')} ${error instanceof ShellSyntaxError ? `syntax error: ${error.message}` : errorText(error)}\n`);
      this.status = 2;
    }
    return this.status;
  }

  /** Run a file line by line. `$1` and the rest are its arguments. */
  private async script(text: string, args: string[], io: ShellIo, name: string): Promise<number> {
    if (this.depth >= MAX_DEPTH) throw new UsageError('scripts are nested too deeply');
    const outer = args.map((_, i) => this.env.get(String(i + 1)));
    args.forEach((arg, i) => this.env.set(String(i + 1), arg));
    this.depth++;
    try {
      let status = 0;
      for (const [i, line] of text.split(/\r?\n/).entries()) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        status = await this.line(line, io);
        io.signal.throwIfAborted();
        // A line the shell could not even read means the rest is not what its author had in mind.
        if (status === 2 || status === 127) {
          io.write(ansi.dim(`${name} stopped at line ${i + 1}\n`));
          break;
        }
      }
      return status;
    } finally {
      this.depth--;
      outer.forEach((value, i) => (value === undefined ? this.env.delete(String(i + 1)) : this.env.set(String(i + 1), value)));
    }
  }

  private async pipeline(commands: Command[], io: ShellIo): Promise<number> {
    let stdin: string | null = null;
    let status = 0;
    for (const [i, command] of commands.entries()) {
      const last = i === commands.length - 1;
      let captured = '';
      status = await this.command(command, stdin, io, last, (text) => { captured += text; });
      stdin = captured;
    }
    return status;
  }

  private async command(command: Command, stdin: string | null, io: ShellIo, last: boolean, capture: (text: string) => void): Promise<number> {
    const err = (text: string) => io.write(`${ansi.red(text)}\n`);
    let name = '';
    try {
      const argv = (await Promise.all(command.words.map((w) => this.expand(w)))).flat();
      name = argv.shift() ?? '';
      let input = stdin;
      let sink: { path: string; append: boolean } | null = null;
      for (const { op, target } of command.redirects) {
        const [file, extra] = await this.expand(target);
        if (!file || extra) throw new ShellSyntaxError('a redirect needs exactly one file');
        const path = resolve(this.cwd, file);
        if (op === '<') input = await this.fs.readText(path);
        else {
          sink = { path, append: op === '>>' };
          // Open first, as a real shell does, so a bad target fails before the command runs.
          await this.fs.writeText(path, '', { append: sink.append });
        }
      }
      if (!name) return 0;
      const spec = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
      if (!spec) {
        err(`${name}: command not found. Try "help".`);
        return 127;
      }
      let buffer = '';
      const ctx: Context = {
        fs: this.fs, cwd: this.cwd, env: this.env, history: this.history, script: (text, args, file) => this.script(text, args, io, file), stdin: input, tty: last && !sink, io, err,
        out: (text) => { if (sink) buffer += text; else if (last) io.write(text); else capture(text); },
        setCwd: (path) => {
          this.env.set('OLDPWD', this.cwd);
          this.env.set('PWD', path);
          this.cwd = path;
          this.onCwd(path);
        },
      };
      const status = (await spec.run(argv, ctx)) ?? 0;
      if (sink && buffer) await this.fs.writeText(sink.path, buffer, { append: sink.append });
      return status;
    } catch (error) {
      if (io.signal.aborted) throw error;
      if (error instanceof UsageError) {
        err(`${name}: ${error.message}`);
        io.write(ansi.dim(`usage: ${COMMANDS[name]?.usage ?? name}\n`));
        return 2;
      }
      if (error instanceof FsError) {
        err(`${name || 'nexosh'}: ${error.path ? `${displayPath(error.path)}: ` : ''}${error.reason}`);
        return 1;
      }
      throw error;
    }
  }

  /** Expand variables, a leading `~`, and globs. Unmatched globs stay literal, as in bash. */
  private async expand(word: Word): Promise<string[]> {
    const parts = word.parts.map((p) => (p.variable ? { ...p, text: p.text === '?' ? String(this.status) : (this.env.get(p.text) ?? '') } : p));
    const first = parts[0];
    if (first && !first.quoted && !first.variable && /^~(\/|$)/.test(first.text)) first.text = HOME + first.text.slice(1);
    const text = parts.map((p) => p.text).join('');
    if (text === '' && parts.every((p) => !p.quoted)) return [];
    const globs = parts.some((p) => !p.quoted && !p.variable && /[*?[]/.test(p.text));
    if (!globs) return [text];
    // Quoted glob characters become bracket classes so that they only match themselves.
    const pattern = parts.map((p) => (p.quoted || p.variable ? p.text.replace(/[*?[]/g, '[$&]') : p.text)).join('');
    const hits = await this.glob(pattern);
    return hits.length ? hits : [text];
  }

  private async glob(pattern: string): Promise<string[]> {
    const absolute = pattern.startsWith('/');
    let found = [{ shown: absolute ? '/' : '', path: absolute ? '/' : this.cwd }];
    for (const piece of pattern.split('/').filter(Boolean)) {
      const next: typeof found = [];
      const test = /[*?[]/.test(piece) ? globToRegExp(piece) : null;
      for (const at of found) {
        const prefix = at.shown && !at.shown.endsWith('/') ? `${at.shown}/` : at.shown;
        if (!test) {
          const path = resolve(at.path, piece);
          if (await this.fs.exists(path).catch(() => false)) next.push({ shown: prefix + piece, path });
          continue;
        }
        const entries = await this.fs.list(at.path).catch(() => []);
        for (const e of entries) {
          if (e.name.startsWith('.') && !piece.startsWith('.')) continue;
          if (test.test(e.name)) next.push({ shown: prefix + e.name, path: e.path });
        }
      }
      found = next;
    }
    return found.map((f) => f.shown).sort();
  }

  async complete(line: string): Promise<Completion> {
    const word = /(?:[^\s\\]|\\.)*$/.exec(line)![0];
    const before = line.slice(0, line.length - word.length).trimEnd();
    const commandPosition = before === '' || /[|;&]$/.test(before);
    const plain = word.replace(/\\(.)/g, '$1');
    let candidates: { name: string; done: string }[];
    let stem: string;
    if (commandPosition && !plain.includes('/')) {
      stem = plain;
      candidates = Object.keys(COMMANDS).sort().map((name) => ({ name, done: ' ' }));
    } else {
      const slash = plain.lastIndexOf('/');
      stem = plain.slice(slash + 1);
      const dir = slash < 0 ? this.cwd : resolve(this.cwd, plain.slice(0, slash + 1));
      const entries = await this.fs.list(dir).catch(() => []);
      candidates = entries.filter((e) => stem.startsWith('.') || !e.name.startsWith('.')).map((e) => ({ name: e.name, done: e.kind === 'directory' ? '/' : ' ' }));
    }
    const matches = candidates.filter((c) => c.name.startsWith(stem));
    if (!matches.length) return { insert: '', options: [] };
    const escape = (s: string) => s.replace(/[\s\\'"$*?[\]|&;<>()#`]/g, '\\$&');
    let common = matches[0]!.name;
    for (const { name } of matches) while (!name.startsWith(common)) common = common.slice(0, -1);
    const insert = escape(common.slice(stem.length));
    return matches.length === 1
      ? { insert: insert + matches[0]!.done, options: [] }
      : { insert, options: insert ? [] : matches.map((m) => m.name + (m.done === '/' ? '/' : '')) };
  }
}

