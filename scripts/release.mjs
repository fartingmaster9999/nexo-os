/**
 * Prepares a pinned release locally: builds for the CDN, then tags a commit holding the source plus
 * dist/. That commit sits beside main, so built files never enter the branch's history.
 *
 * Nothing is pushed. Pushing the tag publishes it, and jsDelivr keeps published versions for good,
 * so that last step is left to a person.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const git = (args, env = {}) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
const fail = (message) => { console.error(message); process.exit(1); };

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const tag = `v${version}`;
if (git(['status', '--porcelain'])) fail('Commit or stash your changes first, so the release matches a commit.');
if (git(['tag', '--list', tag])) fail(`${tag} already exists. Releases are immutable: raise the version in package.json.`);

execFileSync(process.execPath, [join(root, 'scripts/build-cdn.mjs')], { cwd: root, stdio: 'inherit' });

// A throwaway index, so the working tree and staging area are left alone.
const scratch = mkdtempSync(join(tmpdir(), 'nexo-release-'));
try {
  const env = { GIT_INDEX_FILE: join(scratch, 'index') };
  git(['read-tree', 'HEAD'], env);
  git(['add', '--force', 'dist'], env);
  const files = git(['ls-files', '--stage', 'dist'], env).split('\n').map((line) => line.split(/\s+/, 4));
  // The page pins every file by hash, so a line-ending conversion here would break the release.
  for (const [, blob, , path] of files) {
    if (git(['hash-object', '--no-filters', path]) !== blob) fail(`Git altered ${path} while storing it. Check .gitattributes.`);
  }
  const commit = git(['commit-tree', git(['write-tree'], env), '-p', 'HEAD', '-m', `Release ${tag}`]);
  git(['tag', '--annotate', tag, commit, '-m', `NexoOS ${version}`]);
  console.log(`\nTagged ${tag} with ${files.length} built files. Nothing has been published yet.`);
  console.log(`To publish, which cannot be undone:  git push origin ${tag}`);
  console.log('Then host the dist/ folder on your own origin, which serves the page itself and is the fallback.');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
