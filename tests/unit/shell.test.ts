import { beforeEach, describe, expect, it } from 'vitest';
import { SimulatedShell } from '@/apps/terminal/simulated-shell';
import type { ShellIo } from '@/apps/terminal/backend';
import { MemoryDriver } from '@/fs/memory-driver';
import { VirtualFileSystem } from '@/fs/vfs';

let fs: VirtualFileSystem;
let shell: SimulatedShell;
let output: string;
// oxlint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\x1b\[[\d;]*m/g, '');
const events: string[] = [];
const io = (signal = new AbortController().signal): ShellIo => ({
  write: (t) => { output += t; }, clear: () => events.push('clear'), exit: () => events.push('exit'),
  openPath: (p) => events.push(`open ${p}`), launch: (a) => a === 'calculator' && events.push(`launch ${a}`) > 0, columns: 80, signal,
});
const run = async (line: string) => {
  output = '';
  const status = await shell.run(line, io());
  return { status, text: plain(output) };
};

beforeEach(async () => {
  events.length = 0;
  fs = new VirtualFileSystem(new MemoryDriver());
  await fs.init();
  await fs.mkdir('/home/nexo/docs', { recursive: true });
  await fs.writeText('/home/nexo/docs/a.txt', 'apple\nBanana\ncherry\n');
  await fs.writeText('/home/nexo/docs/b.txt', 'banana bread\n');
  await fs.writeText('/home/nexo/docs/my file.md', '# hi\n');
  shell = new SimulatedShell(fs);
});

describe('commands', () => {
  it('covers everyday file work end to end', async () => {
    expect((await run('pwd')).text).toBe('/home/nexo\n');
    expect((await run('mkdir -p x/y && cd x/y && pwd')).text).toBe('/home/nexo/x/y\n');
    await run('echo hello > f && cp f g && mv g ../h');
    expect((await run('cat f ../h')).text).toBe('hello\nhello\n');
    expect((await run('ls -1 ..')).text).toBe('y\nh\n');
    expect((await run('cd - ')).text).toBe('/home/nexo\n');
    expect((await run('rm x')).status).toBe(1);
    expect((await run('rm -r x; ls -1')).text).toBe('docs\n');
  });
  it('moves and copies into existing folders', async () => {
    await run('touch one two && mkdir into && mv one two into && cp -r docs into');
    expect((await run('ls -1 into into/docs')).text).toContain('one\ntwo');
    expect(await fs.exists('/home/nexo/into/docs/a.txt')).toBe(true);
    expect((await run('cp docs copy')).text).toContain('use -r');
    expect((await run('mv docs/a.txt docs/b.txt nowhere')).text).toContain('Not a directory');
  });
  it('protects system folders', async () => {
    expect((await run('rm -rf /home/nexo')).text).toContain('required by the system');
    expect((await run('rm -rf /')).status).toBe(1);
    expect(await fs.exists('/home/nexo/docs/a.txt')).toBe(true);
  });
  it('talks to the desktop through its io only', async () => {
    await run('open docs/a.txt; open calculator; clear; exit');
    expect(events).toEqual(['open /home/nexo/docs/a.txt', 'launch calculator', 'clear', 'exit']);
    expect((await run('open nope')).status).toBe(1);
  });
  it('is honest about unknown commands, including inherited object keys', async () => {
    for (const name of ['sudo', 'constructor', 'toString', '__proto__']) expect((await run(name)).status).toBe(127);
    expect((await run('help')).text).toContain('simulated shell');
  });
});

describe('language', () => {
  it('pipes, redirects and appends', async () => {
    expect((await run('cat docs/a.txt | grep -i AN | wc -l')).text).toBe('1\n');
    await run('echo 1 > n; echo 3 >> n; echo 2 >> n');
    expect((await run('sort -rn < n | head -n 2')).text).toBe('3\n2\n');
  });
  it('short-circuits with && and ||', async () => {
    expect((await run('false && echo no || echo yes')).text).toBe('yes\n');
    expect((await run('true || echo no; echo $?')).text).toBe('0\n');
    expect((await run('cat missing || echo saved')).text).toContain('saved');
  });
  it('handles quoting, escapes and variables', async () => {
    expect((await run(`echo "a  b" 'c $HOME' d\\ e "$USER"`)).text).toBe('a  b c $HOME d e nexo\n');
    expect((await run('export N="two words"; echo ${N}!')).text).toBe('two words!\n');
    expect((await run('cat docs/my\\ file.md')).text).toBe('# hi\n');
    expect((await run('echo "" | wc -c')).text).toBe('1\n');
  });
  it('globs, but never inside quotes', async () => {
    expect((await run('echo docs/*.txt')).text).toBe('docs/a.txt docs/b.txt\n');
    expect((await run('echo "docs/*.txt" ?.nope')).text).toBe('docs/*.txt ?.nope\n');
  });
  it('rejects what it cannot do instead of guessing', async () => {
    for (const bad of ['echo $(ls)', 'echo `ls`', 'sleep 1 &', 'echo "open', '| ls', 'ls |', 'echo >', 'ls &&', '> f']) {
      expect((await run(bad)).status, bad).toBe(2);
    }
  });
  it('reports a failed redirect before running the command', async () => {
    expect((await run('echo x > /nope/f')).status).toBe(1);
    expect((await run('echo x > docs')).text).toContain('Is a directory');
  });
});

describe('completion', () => {
  it('completes commands, paths and escaped names', async () => {
    expect((await shell.complete('pw')).insert).toBe('d ');
    expect((await shell.complete('cat do')).insert).toBe('cs/');
    expect((await shell.complete('cat docs/my')).insert).toBe('\\ file.md ');
    expect((await shell.complete('cat docs/my\\ f')).insert).toBe('ile.md ');
    expect((await shell.complete('ls | gr')).insert).toBe('ep ');
    expect((await shell.complete('cat docs/')).options).toEqual(['a.txt', 'b.txt', 'my file.md']);
  });
});
