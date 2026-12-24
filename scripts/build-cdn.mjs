/**
 * Production build whose code loads from the CDN in package.json ("nexo.cdnBase"), pinned to this
 * version. Set NEXO_CDN_BASE to use another CDN.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { nexo } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const env = { ...process.env, NEXO_CDN_BASE: process.env.NEXO_CDN_BASE || nexo.cdnBase };

for (const args of [['typescript/bin/tsc', '--noEmit'], ['vite/bin/vite.js', 'build']]) {
  const [bin, ...rest] = args;
  const { status } = spawnSync(process.execPath, [`${root}node_modules/${bin}`, ...rest], { cwd: root, stdio: 'inherit', env });
  if (status !== 0) process.exit(status ?? 1);
}
