import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluate, formatResult, groupDigits } from '@/apps/calculator/evaluate';
import { COLS, newGame, tick, turn } from '@/apps/arcade/circuit';
import { parseAddress } from '@/apps/browser/address';
import { APPS, appsFor, searchApps } from '@/apps/registry';
import { LineEditor } from '@/apps/terminal/line-editor';
import type { ShellBackend } from '@/apps/terminal/backend';
import { DEFAULT_SETTINGS, parseSettings } from '@/system/settings';
import { formatBytes } from '@/lib/format';

describe('calculator', () => {
  it.each([
    ['1+2×3', 7], ['(1+2)×3', 9], ['−2^2', -4], ['2^3^2', 512], ['10%', 0.1], ['200×10%', 20], ['√9+1', 4], ['2(3+4)', 14], ['2π', 2 * Math.PI],
    ['8÷4÷2', 1], ['5−−3', 8], ['.5+1.', 1.5], ['1e3+1', 1001], ['(1+2', 3],
  ])('%s = %d', (source, want) => expect(evaluate(source)).toBeCloseTo(want, 12));
  it.each(['1÷0', '√(−1)', '1+', ')', '2)(', 'alert(1)', '1..2', '', '9^999'])('rejects %s', (bad) => expect(() => evaluate(bad)).toThrow());
  it('hides binary rounding noise and groups digits', () => {
    expect(formatResult(evaluate('0.1+0.2'))).toBe('0.3');
    expect(groupDigits('1234567.8901×1000')).toBe('1,234,567.8901×1,000');
    expect(formatResult(1e21)).toBe('1e21');
  });
});

describe('browser address bar', () => {
  const parse = (s: string) => parseAddress(s, 'https://os.example');
  it('only ever yields https pages or local files', () => {
    expect(parse('example.com')).toEqual({ kind: 'web', url: 'https://example.com/' });
    expect(parse('http://example.com/a')).toEqual({ kind: 'web', url: 'https://example.com/a' });
    expect(parse('obsidian glass')).toMatchObject({ kind: 'web', url: expect.stringContaining('search=obsidian%20glass') });
    expect(parse('/home/nexo/x.html')).toEqual({ kind: 'file', path: '/home/nexo/x.html' });
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:void(0)', 'blob:https://a/b', 'https://os.example/']) expect(parse(bad).kind).toBe('error');
  });
});

describe('opening NexoOS inside itself', () => {
  it.each(['https://os.example', 'http://os.example', 'http://os.example/a?b#c', 'HTTP://OS.EXAMPLE', 'os.example', 'os.example:443', 'http://os.example:443/', 'https://os.example.', 'http://user@os.example/'])('refuses %s', (address) => {
    expect(parseAddress(address, 'https://os.example')).toMatchObject({ kind: 'error', message: expect.stringContaining('inside itself') });
  });
  it('also when NexoOS itself is on http or another port', () => {
    expect(parseAddress('http://127.0.0.1:5273/', 'http://127.0.0.1:5273').kind).toBe('error');
    expect(parseAddress('https://os.example:8443', 'https://os.example:8443').kind).toBe('error');
  });
  it.each(['http://os.example.com', 'http://sub.os.example', 'https://os.example:8443', 'http://notos.example'])('still opens %s', (address) => {
    expect(parseAddress(address, 'https://os.example').kind).toBe('web');
  });
});

describe('registry', () => {
  it('has unique ids and sane sizes', () => {
    expect(new Set(APPS.map((a) => a.id)).size).toBe(APPS.length);
    for (const a of APPS) expect(a.size.width >= a.minSize.width && a.size.height >= a.minSize.height, a.id).toBe(true);
    // The build finds each app's code by this folder name. See delivery/plugin.ts.
    for (const a of APPS) expect(existsSync(`src/apps/${a.id}`), a.id).toBe(true);
    for (const id of DEFAULT_SETTINGS.pinned) expect(APPS.some((a) => a.id === id), id).toBe(true);
  });
  it('ranks search and maps file types', () => {
    expect(searchApps('te')[0]!.id).toBe('terminal');
    expect(searchApps('editor')[0]!.id).toBe('editor');
    expect(searchApps('kill').map((a) => a.id)).toEqual(['monitor']);
    expect(appsFor('text/html').map((a) => a.id)).toEqual(['browser', 'editor']);
    expect(appsFor('image/svg+xml').map((a) => a.id)).toEqual(['viewer', 'editor']);
    expect(appsFor('application/zip')).toEqual([]);
  });
});

describe('circuit', () => {
  it('grows on a node, and ends on walls and on itself', () => {
    let g = { ...newGame(() => 0), node: { x: 6, y: 8 } };
    g = tick(g, () => 0);
    expect(g.trace).toHaveLength(4);
    expect(g.score).toBe(1);
    expect(turn(g, 'left')).toBe(g);
    let wall = { ...g, node: { x: 0, y: 0 } };
    for (let i = 0; i < COLS; i++) wall = tick(wall);
    expect(wall.over).toBe(true);
    let loop = { ...g, trace: [5, 4, 3, 2, 1].map((x) => ({ x, y: 8 })), node: { x: 0, y: 0 } };
    for (const dir of ['down', 'left', 'up'] as const) loop = tick(turn(loop, dir));
    expect(loop.over).toBe(true);
  });
});

describe('settings', () => {
  it('survives corrupt, hostile and outdated values', () => {
    expect(parseSettings('{oops')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('null')).toEqual(DEFAULT_SETTINGS);
    const s = parseSettings(JSON.stringify({ accent: 'plaid', textScale: 99, dockIconSize: '40', pinned: ['files', 7], dockAutohide: true, junk: 1 }));
    expect(s).toMatchObject({ accent: 'electric', textScale: 1.4, dockIconSize: 40, pinned: ['files'], dockAutohide: true });
    expect('junk' in s).toBe(false);
  });
  it('formats sizes', () => expect([0, 999, 1500, 999_960, 5e8].map(formatBytes)).toEqual(['0 B', '999 B', '1.5 kB', '1.0 MB', '500 MB']));
});

/** Just enough of a terminal to check what a line looks like after redraws. */
class FakeScreen {
  columns = 20;
  rows: string[][] = [[]];
  x = 0;
  y = 0;
  write(data: string) {
    // oxlint-disable-next-line no-control-regex
    for (const [token] of data.matchAll(/\x1b\[(\d*)([A-Za-z])|\r|\n|[^\x1b]/gu)) {
      const n = Number(/\d+/.exec(token)?.[0] ?? 1);
      if (token === '\r') this.x = 0;
      else if (token === '\n') this.rows[++this.y] ??= [];
      else if (token.endsWith('A') && token.length > 2) this.y -= n;
      else if (token.endsWith('C') && token.length > 2) this.x += n;
      else if (token.endsWith('J') && token.length > 2) { this.rows.length = this.y + 1; this.rows[this.y]!.length = this.x; }
      else if (token.startsWith('\x1b')) continue;
      else {
        if (this.x === this.columns) { this.x = 0; this.rows[++this.y] ??= []; }
        this.rows[this.y]![this.x++] = token;
      }
    }
  }
  get text() { return this.rows.map((r) => Array.from(r, (c) => c ?? ' ').join('')).join('\n'); }
}

describe('terminal line editing', () => {
  const setup = () => {
    const screen = new FakeScreen();
    const lines: string[] = [];
    const shell = { prompt: () => '$ ', history: ['first', 'second'], complete: async () => ({ insert: '', options: [] }) } as unknown as ShellBackend;
    const editor = new LineEditor(screen, shell, (l) => lines.push(l), () => lines.push('EOF'));
    editor.start();
    return { screen, lines, editor, keys: async (...k: string[]) => { for (const key of k) await editor.input(key); } };
  };
  it('edits in the middle of a line that wraps', async () => {
    const { screen, editor, keys } = setup();
    await keys(...'abcdefghijklmnopqrstuvwxyz');
    expect(screen.text).toBe('$ abcdefghijklmnopqr\nstuvwxyz');
    await keys('\x01', 'X', '\x05', '\x7f');
    expect(editor.line).toBe('Xabcdefghijklmnopqrstuvwxy');
    expect(screen.text).toBe('$ Xabcdefghijklmnopq\nrstuvwxy');
  });
  it('stays correct when text ends exactly at the margin', async () => {
    const { screen, keys } = setup();
    await keys(...'123456789012345678', 'Z', '\x7f', '\x7f', 'Q');
    expect(screen.text.trimEnd()).toBe('$ 12345678901234567Q');
  });
  it('walks history and returns to the draft', async () => {
    const { editor, keys } = setup();
    await keys(...'dra', '\x1b[A', '\x1b[A', '\x1b[A');
    expect(editor.line).toBe('first');
    await keys('\x1b[B', '\x1b[B');
    expect(editor.line).toBe('dra');
  });
  it('searches earlier commands with Ctrl+R', async () => {
    const { screen, editor, lines, keys } = setup();
    await keys(...'dra', '\x12', 'i');
    expect(screen.text.trimEnd()).toBe('(search) i: first');
    await keys('\x07'); // Ctrl+G gives up and returns to the draft
    expect(editor.line).toBe('dra');
    await keys('\x12', 's');
    expect(screen.text).toContain('second');
    await keys('\x12');
    expect(screen.text).toContain('first');
    await keys('\r');
    expect(lines).toEqual(['first']);
  });
  it('never runs pasted lines without Enter', async () => {
    const { editor, lines, keys } = setup();
    await keys('rm -rf x\nls\r\n');
    expect(lines).toEqual([]);
    expect(editor.line).toBe('rm -rf x ls ');
    await keys('\r');
    expect(lines).toEqual(['rm -rf x ls ']);
  });
});
