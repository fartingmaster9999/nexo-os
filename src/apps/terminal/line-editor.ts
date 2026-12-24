import type { ShellBackend } from './backend';

export interface Screen {
  write(data: string): void;
  columns: number;
}

/**
 * Readline-style editing over a raw terminal. Handles the line being typed and nothing else;
 * finished lines go to `onLine`.
 */
export class LineEditor {
  private chars: string[] = [];
  private at = 0;
  /** Row of the cursor relative to the prompt's first row, used to redraw wrapped lines. */
  private row = 0;
  private prompt = '';
  private promptWidth = 0;
  private historyAt: number | null = null;
  private draft = '';
  active = false;
  /** Keys pressed while a command runs, replayed at the next prompt. */
  private ahead: string[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly screen: Screen, private readonly shell: ShellBackend, private readonly onLine: (line: string) => void, private readonly onEof: () => void) {}

  start(): void {
    this.prompt = this.shell.prompt();
    // oxlint-disable-next-line no-control-regex
    this.promptWidth = [...this.prompt.replace(/\x1b\[[\d;]*m/g, '')].length;
    this.chars = [];
    this.at = 0;
    this.row = 0;
    this.historyAt = null;
    this.active = true;
    this.screen.write(this.prompt);
    for (const data of this.ahead.splice(0)) void this.input(data);
  }

  get line(): string {
    return this.chars.join('');
  }

  private set(text: string): void {
    this.chars = [...text];
    this.at = this.chars.length;
    this.redraw();
  }

  redraw(): void {
    const { columns } = this.screen;
    const up = this.row > 0 ? `\x1b[${this.row}A` : '';
    const end = this.promptWidth + this.chars.length;
    const cursor = this.promptWidth + this.at;
    // Landing exactly on the right margin leaves the cursor in limbo, so force the wrap.
    const wrap = end > 0 && end % columns === 0 ? '\r\n' : '';
    this.row = Math.floor(cursor / columns);
    const back = Math.floor(end / columns) - this.row;
    this.screen.write(`${up}\r\x1b[J${this.prompt}${this.line}${wrap}${back > 0 ? `\x1b[${back}A` : ''}\r${cursor % columns ? `\x1b[${cursor % columns}C` : ''}`);
  }

  insert(text: string): void {
    this.chars.splice(this.at, 0, ...text);
    this.at += [...text].length;
    this.redraw();
  }

  private finish(suffix = ''): void {
    this.at = this.chars.length;
    this.redraw();
    this.screen.write(`${suffix}\r\n`);
    this.active = false;
  }

  private recall(delta: number): void {
    const { history } = this.shell;
    if (!history.length) return;
    if (this.historyAt === null) {
      if (delta > 0) return;
      this.draft = this.line;
      this.historyAt = history.length;
    }
    const next = Math.max(0, this.historyAt + delta);
    if (next >= history.length) {
      this.historyAt = null;
      this.set(this.draft);
      return;
    }
    this.historyAt = next;
    this.set(history[next]!);
  }

  private wordStart(): number {
    let i = this.at;
    while (i > 0 && this.chars[i - 1] === ' ') i--;
    while (i > 0 && this.chars[i - 1] !== ' ') i--;
    return i;
  }
  private wordEnd(): number {
    let i = this.at;
    while (i < this.chars.length && this.chars[i] === ' ') i++;
    while (i < this.chars.length && this.chars[i] !== ' ') i++;
    return i;
  }
  private cut(from: number, to: number): void {
    if (from === to) return;
    this.chars.splice(from, to - from);
    this.at = from;
    this.redraw();
  }
  private jump(to: number): void {
    this.at = Math.min(this.chars.length, Math.max(0, to));
    this.redraw();
  }

  private async complete(): Promise<void> {
    const { insert, options } = await this.shell.complete(this.chars.slice(0, this.at).join(''));
    if (insert) this.insert(insert);
    else if (options.length) {
      const width = Math.max(...options.map((o) => o.length)) + 2;
      const perRow = Math.max(1, Math.floor(this.screen.columns / width));
      const at = this.at;
      this.at = this.chars.length;
      this.redraw();
      this.screen.write('\r\n');
      for (let i = 0; i < options.length; i += perRow) this.screen.write(options.slice(i, i + perRow).map((o) => o.padEnd(width)).join('').trimEnd() + '\r\n');
      this.row = 0;
      this.at = at;
      this.redraw();
    }
  }

  /** Feed raw terminal input, including pasted text. Strictly in order: completion is asynchronous. */
  input(data: string): Promise<void> {
    this.queue = this.queue.then(() => this.handle(data));
    return this.queue;
  }

  private async handle(data: string): Promise<void> {
    if (!this.active) {
      this.ahead.push(data);
      return;
    }
    const keys: Record<string, () => void | Promise<void>> = {
      '\x7f': () => { if (this.at) this.cut(this.at - 1, this.at); }, '\b': () => { if (this.at) this.cut(this.wordStart(), this.at); },
      '\x1b[3~': () => { if (this.at < this.chars.length) { const at = this.at; this.cut(at, at + 1); } },
      '\x1b[D': () => this.jump(this.at - 1), '\x02': () => this.jump(this.at - 1), '\x1b[C': () => this.jump(this.at + 1), '\x06': () => this.jump(this.at + 1),
      '\x1b[1;5D': () => this.jump(this.wordStart()), '\x1bb': () => this.jump(this.wordStart()), '\x1b[1;5C': () => this.jump(this.wordEnd()), '\x1bf': () => this.jump(this.wordEnd()),
      '\x1b[H': () => this.jump(0), '\x1bOH': () => this.jump(0), '\x01': () => this.jump(0), '\x1b[F': () => this.jump(Infinity), '\x1bOF': () => this.jump(Infinity), '\x05': () => this.jump(Infinity),
      '\x1b[A': () => this.recall(-1), '\x10': () => this.recall(-1), '\x1b[B': () => this.recall(1), '\x0e': () => this.recall(1),
      '\x15': () => this.cut(0, this.at), '\x0b': () => { const at = this.at; this.cut(at, this.chars.length); }, '\x17': () => this.cut(this.wordStart(), this.at),
      '\x0c': () => { this.screen.write('\x1b[2J\x1b[3J\x1b[H'); this.row = 0; this.redraw(); },
      '\x03': () => { this.finish('^C'); this.start(); },
      '\x04': () => { if (!this.chars.length) this.onEof(); },
      '\t': () => this.complete(),
      '\r': () => { const { line } = this; this.finish(); this.onLine(line); },
    };
    const key = Object.hasOwn(keys, data) ? keys[data] : undefined;
    if (key) return void (await key());
    if (data.startsWith('\x1b')) return; // an unsupported key
    // A multi-line paste is joined onto one line rather than run line by line, so that pasted
    // text can never execute before the user has seen it and pressed Enter.
    const text = [...data.replace(/\r\n?|\n/g, ' ')].filter((c) => c >= ' ' && c !== '\x7f').join('');
    if (text) this.insert(text);
  }
}
