/** Builds both ways, twice each, and checks that the results are complete, correct and identical. */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReleaseCdnBase } from '../delivery/cdn-base.ts';
import { fingerprint, listFiles, verifyDist } from './lib/verify.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version, nexo } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const dist = join(root, 'dist');
// Self-hosted last, so that is what dist/ holds afterwards.
for (const [name, args, cdnBase] of [['CDN', ['--cdn'], resolveReleaseCdnBase(nexo.cdnBase, version)], ['Self-hosted', [], null]]) {
  const [first, second] = [1, 2].map(() => {
    const { status, stderr, stdout } = spawnSync(process.execPath, [join(root, 'scripts/build.mjs'), ...args], { cwd: root, encoding: 'utf8' });
    if (status !== 0) { console.error(stdout, stderr); process.exit(1); }
    return fingerprint(dist);
  });
  const problems = verifyDist({ dist, publicDir: join(root, 'public'), version, cdnBase });
  if (first !== second) problems.push('Two builds of the same source differ');
  if (problems.length) { console.error(`${name} build:\n  ${problems.join('\n  ')}`); process.exit(1); }
  console.log(`${name} build: ${listFiles(dist).length} files, all accounted for, identical when built twice.`);
}
