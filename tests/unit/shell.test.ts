import { beforeEach, describe, expect, it } from 'vitest';
import { SimulatedShell } from '@/apps/terminal/simulated-shell';
import type { ShellIo } from '@/apps/terminal/backend';
import { MemoryDriver } from '@/fs/memory-driver';
import { TRASH } from '@/fs/path';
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

describe('text tools and scripts', () => {
  it('counts, cuts, translates and copies text along the way', async () => {
    expect((await run('seq 3 | tee n | tr 1-3 a-c; cat n')).text).toBe('a\nb\nc\n1\n2\n3\n');
    expect((await run('echo "a,b,c" | cut -d , -f 3,1')).text).toBe('c,a\n');
    expect((await run('echo hello | tr -d l')).text).toBe('heo\n');
    await run('echo x > d; echo x >> d; echo y >> d');
    expect((await run('uniq -c d')).text).toBe('    2 x\n    1 y\n');
    for (const bad of ['seq a', 'seq 1 999999', 'cut -f x', 'sleep -1', 'tr a']) expect((await run(bad)).status, bad).not.toBe(0);
  });
  it('compares two files', async () => {
    await run('seq 5 > one; echo 1 > two; echo 2 >> two; echo new >> two; echo 4 >> two; echo 5 >> two');
    const { text, status } = await run('diff one two');
    expect(text).toContain('- 3');
    expect(text).toContain('+ new');
    expect(status).toBe(1);
    expect(await run('diff one one')).toEqual({ status: 0, text: '' });
  });
  it('runs a script with arguments, and stops one that runs itself', async () => {
    await fs.writeText('/home/nexo/hi.sh', '# greet\necho "hello $1"\n\nmkdir -p out && echo done > out/f\n');
    expect((await run('sh hi.sh Ada; cat out/f')).text).toBe('hello Ada\ndone\n');
    await fs.writeText('/home/nexo/loop.sh', 'sh loop.sh\n');
    expect((await run('sh loop.sh')).status).not.toBe(0);
  });
  it('lists, prints and restores earlier versions', async () => {
    fs.history = true;
    await run('echo first > v');
    await run('echo 2 > v');
    expect((await run('versions v')).text).toMatch(/^ {2}1 .* 6 B\n$/);
    expect((await run('versions v 1')).text).toBe('first\n');
    await run('restore v 1');
    expect((await run('cat v')).text).toBe('first\n');
    expect((await run('versions v 9')).status).toBe(2);
    await run('trash v');
    expect([await fs.exists('/home/nexo/v'), await fs.exists(`${TRASH}/v`)]).toEqual([false, true]);
  });
  it('can stop waiting', async () => {
    const stop = new AbortController();
    const waiting = shell.run('sleep 60', io(stop.signal));
    stop.abort();
    expect(await waiting).not.toBe(0);
  });
  it('controls the desktop only through what the desktop offers', async () => {
    const asked: unknown[] = [];
    const desktop: ShellIo['desktop'] = {
      actions: () => [{ name: 'timer.start', description: 'Start a timer', input_schema: { required: ['minutes'], properties: { minutes: { type: 'number', description: 'How long' }, quiet: { type: 'boolean', description: 'Quiet' }, path: { type: 'string', description: 'A file' } } } }],
      perform: async (name, args) => { asked.push([name, args]); return { ok: args.minutes !== 0, text: 'said so' }; },
    };
    const nexo = async (line: string) => { output = ''; return [await shell.run(line, { ...io(), desktop }), plain(output)] as const; };
    expect(await nexo('nexo timer.start minutes=5 quiet=on path=docs')).toEqual([0, 'said so\n']);
    expect(asked).toEqual([['timer.start', { minutes: 5, quiet: true, path: '/home/nexo/docs' }]]);
    expect((await nexo('nexo timer.start minutes=0'))[0]).toBe(1);
    expect((await nexo('nexo'))[1]).toContain('timer.start');
    expect((await nexo('nexo help timer.start'))[1]).toContain('quiet (optional)');
    for (const bad of ['nexo erase.everything', 'nexo timer.start five', 'nexo help constructor']) expect((await nexo(bad))[0], bad).toBe(2);
    // An unset variable must not mean "this folder", nor a typing mistake "off".
    for (const bad of ['nexo timer.start path=$UNSET', 'nexo timer.start minutes=']) expect((await nexo(bad))[0], bad).toBe(2);
    expect(asked).toHaveLength(2);
    await nexo('nexo timer.start minutes=5 quiet=banana');
    expect(asked.at(-1)).toEqual(['timer.start', { minutes: 5, quiet: 'banana' }]); // which the action refuses
    expect((await run('nexo')).status).toBe(2); // no desktop at all
  });
  it('remembers commands it is given back', async () => {
    const again = new SimulatedShell(fs, undefined, undefined, ['ls', 'pwd']);
    expect(again.history).toEqual(['ls', 'pwd']);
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
