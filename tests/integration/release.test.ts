import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanEnv } from '../../scripts/lib/env.mjs';
import { listFiles, verifyDist } from '../../scripts/lib/verify.mjs';

/**
 * The real release script, in scratch repositories with a scratch "origin". The build itself is
 * real too, but made once: in the scratch repositories, "build:cdn" copies it into place.
 */
const root = resolve('.');
const { version, nexo } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; nexo: { cdnBase: string } };
const cdnBase = nexo.cdnBase.replace('{version}', version);
const tag = `v${version}`;
const HOSTILE = { NEXO_CDN_BASE: 'https://evil.example/x@1.0.0/dist/', NODE_ENV: 'development', VITE_SECRET: 'leak', GIT_DIR: '/nowhere', GIT_INDEX_FILE: '/nowhere/index', NODE_OPTIONS: '--title=x', npm_config_registry: 'https://evil.example/' };

let base: string;
let built: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'nexo-release-test-'));
  built = join(base, 'built');
  const run = spawnSync(process.execPath, ['scripts/build.mjs', '--cdn', '--outDir', built], { encoding: 'utf8', env: { ...process.env, ...HOSTILE } });
  expect(run.status, run.stdout + run.stderr).toBe(0);
}, 60_000);
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', env: cleanEnv() }).trim();
let count = 0;
interface Repo { dir: string; origin: string; log: string; edit: (path: string, text: string) => void; commit: () => void; release: (env?: Record<string, string>) => Promise<{ ok: boolean; output: string }>; tags: () => string; steps: () => string[] }

function repository(change: { pkg?: (pkg: Record<string, any>) => void } = {}): Repo {
  const dir = join(base, `repo-${++count}`);
  const origin = `${dir}-origin.git`;
  const log = `${dir}.log`;
  mkdirSync(dir);
  for (const path of ['scripts', 'delivery', 'public', '.gitignore', '.gitattributes']) cpSync(join(root, path), join(dir, path), { recursive: true });
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/main.ts'), 'export {};\n');
  writeFileSync(join(dir, 'fake.mjs'), `import { appendFileSync, cpSync } from 'node:fs';
const step = process.argv[2];
appendFileSync(process.env.STEP_LOG, step + ' ' + JSON.stringify(Object.keys(process.env).filter((k) => /^(NEXO_|VITE_|NODE_ENV|NODE_OPTIONS|GIT_)/.test(k))) + '\\n');
if (process.env.FAIL_STEP === step) process.exit(1);
if (step === 'build') { cpSync(process.env.BUILT, 'dist', { recursive: true }); if (process.env.EXTRA) appendFileSync('dist/' + process.env.EXTRA, process.env.EXTRA_RANDOM ? String(Math.random()) : 'x'); }
`);
  const pkg: Record<string, any> = { name: 'scratch', version, private: true, type: 'module', nexo: { ...nexo }, scripts: { check: 'node fake.mjs check', 'test:e2e': 'node fake.mjs e2e', 'build:cdn': 'node fake.mjs build' } };
  change.pkg?.(pkg);
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ name: 'scratch', version: pkg.version, lockfileVersion: 3, requires: true, packages: { '': { name: 'scratch', version: pkg.version } } }, null, 2) + '\n');
  git(base, 'init', '-q', '--bare', origin);
  git(dir, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['core.autocrlf', 'true'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']] as const) git(dir, 'config', key, value);
  git(dir, 'remote', 'add', 'origin', origin);
  const commit = () => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'work'); };
  commit();
  git(dir, 'push', '-q', 'origin', 'main');
  return {
    dir, origin, log, commit,
    edit: (path, text) => writeFileSync(join(dir, path), text),
    release: (env = {}) => new Promise((done) => {
      const child = spawn(process.execPath, ['scripts/release.mjs'], { cwd: dir, env: { ...process.env, STEP_LOG: log, BUILT: built, ...env } });
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output += d; });
      child.on('close', (code) => done({ ok: code === 0, output }));
    }),
    tags: () => git(dir, 'tag', '--list'),
    steps: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
  };
}

describe('building for the CDN', () => {
  it('uses only the address in package.json, whatever the environment says', () => {
    const release = JSON.parse(readFileSync(join(built, 'release.json'), 'utf8')) as { cdnBase: string };
    expect(release.cdnBase).toBe(cdnBase);
    for (const file of listFiles(built)) expect(readFileSync(join(built, file), 'latin1')).not.toContain('evil.example');
    expect(verifyDist({ dist: built, publicDir: 'public', version, cdnBase })).toEqual([]);
    // NODE_ENV=development would have shipped React's development build.
    expect(listFiles(built).filter((f) => f.endsWith('.js')).some((f) => readFileSync(join(built, f), 'utf8').includes('react.dev/link/'))).toBe(false);
  });
});

it('starts with a small core, which leaves out what starting does not need', () => {
  const { core, files } = JSON.parse(readFileSync(join(built, 'release.json'), 'utf8')) as { core: string[]; files: Record<string, unknown> };
  const read = (names: string[]) => names.map((name) => readFileSync(join(built, name)));
  expect(core).toHaveLength(4);
  const size = read(core).reduce((sum, data) => sum + gzipSync(data).length, 0) / 1024;
  expect(size, 'kB of core, compressed. Something that belongs in src/parts may have been imported directly').toBeLessThan(132);
  // One sentence from each part. Finding it in the core means the part went along with it.
  const text = Buffer.concat(read(core)).toString();
  for (const [part, sentence] of [['actions', 'You decided against it'], ['look', 'There is no preview for this kind of file'], ['popups', 'Click or press any key to resume'], ['backup', 'not a NexoOS backup']] as const) {
    const [file] = Object.keys(files).filter((name) => name.startsWith(`assets/${part}-`));
    expect(readFileSync(join(built, file!), 'utf8'), part).toContain(sentence);
    expect(text, part).not.toContain(sentence);
  }
});

describe('checking a build', () => {
  const tampered = (change: (dir: string) => void) => {
    const dir = join(base, `dist-${++count}`);
    cpSync(built, dir, { recursive: true });
    change(dir);
    return verifyDist({ dist: dir, publicDir: 'public', version, cdnBase }).join('\n');
  };
  const js = () => listFiles(built).find((f) => f.includes('NotesApp'))!;
  it.each<[string, (dir: string) => void, RegExp]>([
    ['an extra file', (d) => writeFileSync(join(d, 'notes.txt'), 'x'), /Unexpected file: dist\/notes\.txt/],
    ['an .env file', (d) => writeFileSync(join(d, '.env'), 'KEY=1'), /Unexpected file: dist\/\.env/],
    ['a stale asset', (d) => writeFileSync(join(d, 'assets/old-123.js'), 'x'), /Unexpected file/],
    ['an altered asset', (d) => appendFileSync(join(d, js()), ' '), /Missing or altered/],
    ['a missing asset', (d) => rmSync(join(d, js())), /Missing or altered/],
    ['altered notices', (d) => appendFileSync(join(d, 'third-party-notices.txt'), 'x'), /altered|differs/],
    ['a missing page', (d) => rmSync(join(d, 'index.html')), /index\.html is missing/],
    ['weaker headers', (d) => writeFileSync(join(d, '_headers'), readFileSync(join(d, '_headers'), 'utf8').replace("frame-ancestors 'none'", 'frame-ancestors *')), /does not match the headers/],
    ['a page pointing elsewhere', (d) => appendFileSync(join(d, 'index.html'), '<script src="https://evil.example/x.js"></script>'), /refers to https:\/\/evil/],
    ['the CDN outside its folder', (d) => appendFileSync(join(d, 'index.html'), '<script src="https://cdn.jsdelivr.net/gh/evil/x@1/x.js"></script>'), /refers to/],
  ])('notices %s', (_name, change, message) => { expect(tampered(change)).toMatch(message); });
  it('notices another version or another CDN', () => {
    expect(verifyDist({ dist: built, publicDir: 'public', version: '9.9.9', cdnBase }).join()).toMatch(/not 9\.9\.9/);
    expect(verifyDist({ dist: built, publicDir: 'public', version, cdnBase: 'https://other.example.com/x@v1.0.0/dist/' }).join()).toMatch(/Built for the CDN/);
  });
});

describe.concurrent('releasing', { timeout: 60_000 }, () => {
  it('tags the source plus a verified dist/, after every check, and pushes nothing', async () => {
    const repo = repository();
    mkdirSync(join(repo.dir, 'dist'));
    repo.edit('dist/.env', 'STALE_SECRET=1'); // ignored, and left over from some earlier build
    repo.edit('.env', 'SECRET=1');
    const before = { head: git(repo.dir, 'rev-parse', 'HEAD'), remote: git(repo.dir, 'ls-remote', 'origin') };
    const { GIT_DIR: _a, GIT_INDEX_FILE: _b, ...env } = HOSTILE;
    const { ok, output } = await repo.release({ ...env, GIT_DIR: '/nowhere', GIT_INDEX_FILE: '/nowhere/index' });
    expect(ok, output).toBe(true);
    expect(repo.steps()).toEqual(['check []', 'e2e []', 'build []', 'build []']);
    expect(repo.tags()).toBe(tag);
    expect(output).toContain('Test <test@example.invalid>'); // shown before it becomes public
    const added = git(repo.dir, 'diff', '--name-only', 'main', tag).split('\n');
    expect(added).toEqual(listFiles(built).map((f) => `dist/${f}`).sort());
    // Byte for byte, even with core.autocrlf on.
    for (const file of listFiles(built)) expect(execFileSync('git', ['show', `${tag}:dist/${file}`], { cwd: repo.dir, env: cleanEnv(), maxBuffer: 1 << 26 }).equals(readFileSync(join(built, file))), file).toBe(true);
    expect({ head: git(repo.dir, 'rev-parse', 'HEAD'), remote: git(repo.dir, 'ls-remote', 'origin') }).toEqual(before);
    expect(git(repo.dir, 'status', '--porcelain')).toBe('');
    expect(git(repo.dir, 'worktree', 'list').split('\n')).toHaveLength(1);
    const again = await repo.release();
    expect(again.ok).toBe(false);
    expect(again.output).toContain('already exists');
  });

  /** Each of these must stop before anything is built. */
  it.each<[string, RegExp, (repo: Repo) => void]>([
    ['another branch', /made from main, not feature/, (r) => git(r.dir, 'switch', '-q', '-c', 'feature')],
    ['a detached commit', /not a detached commit/, (r) => git(r.dir, 'switch', '-q', '--detach')],
    ['an uncommitted change', /Commit or stash/, (r) => r.edit('src/main.ts', 'changed')],
    ['an untracked file', /Commit or stash/, (r) => r.edit('public/new.txt', 'x')],
    ['an ignored .env in public/', /public\/\.env/, (r) => r.edit('public/.env', 'KEY=1')],
    ['an ignored log in public/', /public\/debug\.log/, (r) => r.edit('public/debug.log', 'x')],
    ['a file hidden by .git/info/exclude', /public\/private\.txt/, (r) => { r.edit('.git/info/exclude', 'private.txt\n'); r.edit('public/private.txt', 'x'); }],
    ['a change hidden by assume-unchanged', /overlook changes/, (r) => { git(r.dir, 'update-index', '--assume-unchanged', 'src/main.ts'); r.edit('src/main.ts', 'hidden'); }],
    ['a change hidden by skip-worktree', /overlook changes/, (r) => { git(r.dir, 'update-index', '--skip-worktree', 'src/main.ts'); r.edit('src/main.ts', 'hidden'); }],
    ['an existing local tag', /already exists/, (r) => git(r.dir, 'tag', tag)],
    ['a tag that exists only on origin', /already published on origin/, (r) => { git(r.dir, 'tag', tag); git(r.dir, 'push', '-q', 'origin', tag); git(r.dir, 'tag', '-d', tag); }],
    ['an origin that cannot be reached', /Could not ask origin/, (r) => git(r.dir, 'remote', 'set-url', 'origin', `${r.origin}-gone`)],
    ['no origin', /Could not ask origin/, (r) => git(r.dir, 'remote', 'remove', 'origin')],
  ])('refuses %s', async (name, message, arrange) => {
    const repo = repository();
    arrange(repo);
    const { ok, output } = await repo.release();
    expect(ok).toBe(false);
    expect(output).toMatch(message);
    expect(repo.steps()).toEqual([]);
    if (!name.includes('local tag')) expect(repo.tags()).toBe('');
  });

  it.each<[string, string | undefined]>([
    ['localhost', 'http://127.0.0.1:4274/r@v{version}/dist/'], ['another version', 'https://cdn.jsdelivr.net/gh/o/r@v9.9.9/dist/'], ['a branch', 'https://cdn.jsdelivr.net/gh/o/r@main/dist/'], ['plain http', 'http://cdn.jsdelivr.net/gh/o/r@v{version}/dist/'], ['no address', undefined],
  ])('refuses a committed CDN address with %s, even if the environment has a good one', async (_name, address) => {
    const repo = repository({ pkg: (p) => { p.nexo.cdnBase = address; } });
    const { ok, output } = await repo.release({ NEXO_CDN_BASE: cdnBase });
    expect(ok).toBe(false);
    expect(output).toMatch(/CDN|cdnBase/);
    expect([repo.steps(), repo.tags()]).toEqual([[], '']);
  });

  it.each<[string, Record<string, string>, RegExp]>([
    ['the checks fail', { FAIL_STEP: 'check' }, /"npm run check" failed/],
    ['the browser tests fail', { FAIL_STEP: 'e2e' }, /"npm run test:e2e" failed/],
    ['the build fails', { FAIL_STEP: 'build' }, /"npm run build:cdn" failed/],
    ['the build contains something extra', { EXTRA: 'surprise.txt' }, /Unexpected file: dist\/surprise\.txt/],
    ['the build is not reproducible', { EXTRA: 'surprise.txt', EXTRA_RANDOM: '1' }, /Two builds of the same commit differ/],
  ])('makes no tag when %s', async (_name, env, message) => {
    const repo = repository();
    const { ok, output } = await repo.release(env);
    expect(ok).toBe(false);
    expect(output).toMatch(message);
    expect(repo.tags()).toBe('');
    expect(git(repo.dir, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('refuses if Git would store anything but the exact bytes that were built', async () => {
    const repo = repository();
    // Stands in for any conversion on the way into Git, such as line endings or keywords.
    git(repo.dir, 'config', 'filter.convert.clean', 'tr a b');
    repo.edit('.gitattributes', '* text=auto eol=lf\ndist/*.js filter=convert\n');
    repo.commit();
    const { ok, output } = await repo.release();
    expect(ok).toBe(false);
    expect(output).toMatch(/Git altered dist\/.*\.js while storing it/);
    expect(repo.tags()).toBe('');
  });
});
