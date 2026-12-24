/**
 * Production build. With --cdn, code loads from "nexo.cdnBase" in package.json, pinned to this
 * version. Other arguments go to Vite. The address never comes from the environment, so a stray
 * variable cannot redirect it.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveReleaseCdnBase } from '../delivery/cdn-base.ts';
import { cleanEnv } from './lib/env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version, nexo } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const extra = process.argv.slice(2).filter((arg) => arg !== '--cdn');
const cdnBase = extra.length < process.argv.length - 2 ? resolveReleaseCdnBase(nexo?.cdnBase, version) : '';
const env = cleanEnv({ NODE_ENV: 'production', NEXO_CDN_BASE: cdnBase });

for (const [bin, ...args] of [['typescript/bin/tsc', '--noEmit'], ['vite/bin/vite.js', 'build', '--mode', 'production', ...extra]]) {
  const { status } = spawnSync(process.execPath, [`${root}node_modules/${bin}`, ...args], { cwd: root, stdio: 'inherit', env });
  if (status !== 0) process.exit(status ?? 1);
}
