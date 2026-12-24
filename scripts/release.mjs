/**
 * Prepares a pinned release locally: checks and builds the current commit in a clean checkout, then
 * tags a commit holding the source plus dist/. That commit sits beside main, so built files never
 * enter the branch's history.
 *
 * Nothing is pushed or deployed. Pushing the tag publishes it, and jsDelivr keeps published
 * versions for good, so that last step is left to a person.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReleaseCdnBase } from '../delivery/cdn-base.ts';
import { cleanEnv } from './lib/env.mjs';
import { fingerprint, verifyDist } from './lib/verify.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };
const git = (args, { cwd = root, env = {} } = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, env: cleanEnv({ GIT_TERMINAL_PROMPT: '0', ...env }) }).trimEnd();
const lines = (text) => text.split('\n').filter(Boolean);

function preflight() {
  // Everything comes from the committed package.json. No option or variable can change it.
  const { version, nexo } = JSON.parse(git(['show', 'HEAD:package.json']));
  let cdnBase;
  try { cdnBase = resolveReleaseCdnBase(nexo?.cdnBase, version); } catch (error) { refuse(error.message); }
  const tag = `v${version}`;

  let branch = '';
  try { branch = git(['symbolic-ref', '--short', 'HEAD']); } catch { /* detached */ }
  if (branch !== 'main') refuse(`Releases are made from main, not ${branch || 'a detached commit'}.`);
  const hidden = lines(git(['ls-files', '-v'])).filter((line) => !line.startsWith('H '));
  if (hidden.length) refuse(`Git was told to overlook changes in these files:\n  ${hidden.join('\n  ')}`);
  if (git(['status', '--porcelain', '--untracked-files=all'])) refuse('Commit or stash your changes first, so the release matches a commit.');
  // The build below cannot see ignored files. Finding one here still means something is wrong.
  const ignored = lines(git(['status', '--porcelain', '--ignored', '--untracked-files=all', '--', 'public', 'src', 'delivery']));
  if (ignored.length) refuse(`These ignored files sit among the files that are built. Move them elsewhere:\n  ${ignored.map((l) => l.slice(3)).join('\n  ')}`);

  if (git(['tag', '--list', tag])) refuse(`${tag} already exists. Releases are immutable: raise the version in package.json.`);
  let remote;
  try { remote = git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]); } catch { refuse('Could not ask origin which tags exist, so it is not certain that this version is new.'); }
  if (remote) refuse(`${tag} is already published on origin. Raise the version in package.json.`);
  return { version, cdnBase, tag, commit: git(['rev-parse', 'HEAD']) };
}

function release({ version, cdnBase, tag, commit }, scratch) {
  const checkout = join(scratch, 'source');
  const dist = join(checkout, 'dist');
  const npm = (command) => {
    console.log(`\n> npm ${command}`);
    // A fixed string, never user input. npm is a script on Windows, which needs a shell.
    if (spawnSync(`npm ${command}`, { cwd: checkout, stdio: 'inherit', shell: true, env: cleanEnv() }).status !== 0) refuse(`"npm ${command}" failed, so nothing was tagged.`);
  };
  // Only committed files exist here: no ignored files, no .env, no old dist/, no local node_modules.
  git(['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', checkout, commit]);
  npm('ci --ignore-scripts');
  npm('run check');
  npm('run test:e2e');
  const [first, second] = [1, 2].map(() => { rmSync(dist, { recursive: true, force: true }); npm('run build:cdn'); return fingerprint(dist); });
  if (first !== second) refuse('Two builds of the same commit differ, so nothing was tagged.');
  const problems = verifyDist({ dist, publicDir: join(checkout, 'public'), version, cdnBase });
  if (problems.length) refuse(`The build is not fit to release:\n  ${problems.join('\n  ')}`);
  if (git(['status', '--porcelain', '--untracked-files=all'], { cwd: checkout })) refuse('Checking or building changed the source, so nothing was tagged.');

  // A throwaway index, so nobody's staging area is touched.
  const at = { cwd: checkout, env: { GIT_INDEX_FILE: join(scratch, 'index') } };
  git(['read-tree', commit], at);
  git(['add', '--force', '--', 'dist'], at);
  const files = lines(git(['ls-files', '--stage', '--', 'dist'], at)).map((line) => line.split(/\s+/, 4));
  // The page pins every file by hash, so a line-ending conversion here would break the release.
  for (const [, blob, , path] of files) {
    if (git(['hash-object', '--no-filters', path], at) !== blob) refuse(`Git altered ${path} while storing it. Check .gitattributes.`);
  }
  const tree = git(['write-tree'], at);
  const stray = lines(git(['diff-tree', '-r', '--name-only', commit, tree])).filter((path) => !path.startsWith('dist/'));
  if (stray.length) refuse(`The release would change more than dist/: ${stray.join(', ')}`);
  const made = git(['commit-tree', tree, '-p', commit, '-m', `Release ${tag}`]);
  git(['tag', '--annotate', tag, made, '-m', `NexoOS ${version}`]);
  console.log(`\nTagged ${tag} with ${files.length} built files. Nothing has been published yet.`);
  console.log(`It names its author, which publishing makes public: ${git(['log', '-1', '--format=%an <%ae>', made])}`);
  console.log(`To publish, which cannot be undone:  git push origin ${tag}`);
  console.log(`Then host the files in ${tag}:dist/ on your own origin. See docs/DELIVERY.md.`);
}

let scratch;
try {
  const plan = preflight();
  scratch = mkdtempSync(join(tmpdir(), 'nexo-release-'));
  release(plan, scratch);
} catch (error) {
  console.error(error instanceof Refusal ? `\n${error.message}` : error);
  process.exitCode = 1;
} finally {
  if (scratch) {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    git(['worktree', 'prune']);
  }
}
