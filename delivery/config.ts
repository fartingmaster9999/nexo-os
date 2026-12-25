import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin, UserConfig } from 'vite';
import { nexoDelivery, type DeliveryOptions } from './plugin.ts';

/**
 * Every file says that it has begun to run. If the CDN copy cannot be imported and this was never
 * said, nothing ran, and delivery/cdn-loader.js may safely start again from the page's own server.
 */
const STARTED = 'globalThis.__nexoStarted=1;';

/**
 * Vite wraps every import() in a kilobyte of code that fetches the stylesheets and preloads of that
 * file. Here there are none, which delivery/plugin.ts checks, so all that is left is the import.
 */
const plainImports: Plugin = {
  name: 'nexo-plain-imports',
  apply: 'build',
  enforce: 'pre',
  load: (id) => (id.endsWith('vite/preload-helper.js') ? 'export const __vitePreload = (load) => load();' : undefined),
};

/**
 * Every line of an icon carries a random React key. Keys matter only to lists that change, which
 * these never do, and random text is the one thing that does not compress.
 */
const iconsWithoutKeys: Plugin = {
  name: 'nexo-icons-without-keys',
  apply: 'build',
  transform: {
    filter: { id: /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/ },
    handler: (code) => ({ code: code.replace(/,\s*key: "[a-z0-9]+"/g, ''), map: null }),
  },
};

/** The whole build configuration. Tests use it to make several releases side by side. */
export const nexoConfig = (options: DeliveryOptions): UserConfig => ({
  root: fileURLToPath(new URL('..', import.meta.url)),
  // Relative URLs make one build work from any folder on any host, including a CDN path.
  base: './',
  // Nothing here reads .env files, so nothing in one can reach a build.
  envDir: false,
  plugins: [plainImports, iconsWithoutKeys, react(), tailwindcss(), nexoDelivery(options)],
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  define: { __NEXO_VERSION__: JSON.stringify(options.version) },
  build: {
    target: 'es2023', assetsInlineLimit: 0, reportCompressedSize: false, sourcemap: false,
    // Vite's preload helper adds links without hashes. The delivery plugin does this job instead.
    modulePreload: false,
    // One stylesheet, loaded and verified at startup, so no app brings an unverified one later.
    cssCodeSplit: false,
    // Everything two files share is part of the core, which delivery/plugin.ts depends on.
    rolldownOptions: { output: { banner: STARTED, codeSplitting: { groups: [{ name: 'shared', minShareCount: 2 }] } } },
  },
  server: { port: 5273, strictPort: true, host: '127.0.0.1' },
  preview: { port: 4273, strictPort: true, host: '127.0.0.1' },
});
