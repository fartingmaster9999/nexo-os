import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { resolveCdnBase } from './delivery/cdn-base.ts';
import { nexoDelivery } from './delivery/plugin.ts';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  // Relative URLs make one build work from any folder on any host, including a CDN path.
  base: './',
  plugins: [react(), tailwindcss(), nexoDelivery({ version, cdnBase: resolveCdnBase(process.env.NEXO_CDN_BASE, version) })],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  define: { __NEXO_VERSION__: JSON.stringify(version) },
  build: { target: 'es2023', modulePreload: { polyfill: false }, assetsInlineLimit: 0, reportCompressedSize: false,
    // One shared icon chunk instead of a request per glyph.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'glyphs', test: /lucide-react/, minShareCount: 2 }] } } },
  },
  server: { port: 5273, strictPort: true, host: '127.0.0.1' },
  preview: { port: 4273, strictPort: true, host: '127.0.0.1' },
});
