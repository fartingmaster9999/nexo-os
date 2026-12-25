/**
 * Prepares a published release for Vercel: npm run vercel:output -- v0.1.0
 * Writes dist-vercel/.vercel/output, which "vercel deploy --prebuilt" uploads as it is. Deploys nothing.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { vercelOutput } from '../delivery/vercel.ts';
import { withPublished } from './lib/published.mjs';

const output = fileURLToPath(new URL('../dist-vercel/.vercel/output/', import.meta.url));
try {
  await withPublished(process.argv[2], ({ dist, release }) => {
    // Only this folder: beside it, Vercel keeps which project the folder belongs to.
    rmSync(output, { recursive: true, force: true });
    mkdirSync(output, { recursive: true });
    cpSync(dist, `${output}static`, { recursive: true });
    writeFileSync(`${output}config.json`, `${JSON.stringify(vercelOutput(release.headers), null, 2)}\n`);
    console.log(`dist-vercel/ holds release ${release.id}. Nothing has been deployed: see docs/STAGING.md.`);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
