import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { resolveCdnBase } from './delivery/cdn-base.ts';
import { nexoConfig } from './delivery/config.ts';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// scripts/build.mjs always sets NEXO_CDN_BASE itself. A value from the surrounding shell only
// matters when Vite is run directly.
export default defineConfig(nexoConfig({ version, cdnBase: resolveCdnBase(process.env.NEXO_CDN_BASE, version) }));
