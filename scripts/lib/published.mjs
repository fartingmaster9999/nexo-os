/** Reads a release from its tag, which is what jsDelivr serves, and never from the working folder. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReleaseCdnBase } from '../../delivery/cdn-base.ts';
import { cleanEnv } from './env.mjs';
import { verifyDist } from './verify.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (args, encoding = 'utf8') => execFileSync('git', args, { cwd: root, encoding, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, env: cleanEnv({ GIT_TERMINAL_PROMPT: '0' }) });

/**
 * Checks out dist/ of `tag` into a temporary folder, verifies it and passes it to `use`. Refuses a
 * tag that is not on origin, or is a different one there: jsDelivr would have other files, or none.
 */
export async function withPublished(tag, use) {
  if (!/^v\d+\.\d+\.\d+(-[\w.]+)?$/.test(tag ?? '')) throw new Error('Name the release tag, for example v0.1.0.');
  let local;
  try { local = git(['rev-parse', '--verify', `refs/tags/${tag}`]).trim(); } catch { throw new Error(`There is no tag ${tag} here. Get it with: git fetch origin tag ${tag}`); }
  const remote = git(['ls-remote', 'origin', `refs/tags/${tag}`]).split(/\s/)[0];
  if (!remote) throw new Error(`${tag} has not been published. Push the tag first, which cannot be undone.`);
  if (remote !== local) throw new Error(`${tag} here is not the ${tag} on origin.`);

  const { version, nexo } = JSON.parse(git(['show', `${local}:package.json`]));
  if (tag !== `v${version}`) throw new Error(`${tag} contains version ${version}.`);
  const cdnBase = resolveReleaseCdnBase(nexo?.cdnBase, version);
  const scratch = mkdtempSync(join(tmpdir(), 'nexo-published-'));
  try {
    for (const path of git(['ls-tree', '-r', '-z', '--name-only', local, '--', 'dist', 'public']).split('\0').filter(Boolean)) {
      const target = join(scratch, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, git(['cat-file', 'blob', `${local}:${path}`], 'buffer'));
    }
    const dist = join(scratch, 'dist');
    const problems = verifyDist({ dist, publicDir: join(scratch, 'public'), version, cdnBase });
    if (problems.length) throw new Error(`${tag} is not a good release:\n  ${problems.join('\n  ')}`);
    return await use({ dist, version, cdnBase, release: JSON.parse(readFileSync(join(dist, 'release.json'), 'utf8')) });
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
