/**
 * Builds NexoOS three times, then serves it:
 *   4273  the normal build
 *   4274  a stand-in CDN. Each page origin has its own switch between up, down and tampered
 *   4275  the origin for the CDN build
 * dist-e2e-next is a second release, which the upgrade tests deploy over the first.
 */
import { build, mergeConfig } from 'vite';
import { nexoConfig } from '../../delivery/config.ts';
import { serve } from './site.mjs';

const make = (outDir, version, cdnBase = null) =>
  build(mergeConfig(nexoConfig({ version, cdnBase }), { configFile: false, logLevel: 'warn', build: { outDir, emptyOutDir: true } }));
// One after the other: Vite locks a project while it builds.
await make('dist-e2e', '0.0.1');
await make('dist-e2e-next', '0.0.2');
await make('dist-e2e-cdn', '0.0.1', 'http://127.0.0.1:4274/');

// Keyed by the page's origin, so tests that run together do not affect each other.
const state = {};
const of = (port) => (state[port] ??= { mode: 'up', hits: 0 });
const cdn = await serve('dist-e2e-cdn', 4274);
cdn.intercept = (path, req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const [, command, port, value] = path.split('/');
  if (command === '__mode') { state[port] = { mode: value, hits: 0 }; res.end(value); return true; }
  if (command === '__hits') { res.end(String(of(port).hits)); return true; }
  const site = of((req.headers.origin ?? '').split(':')[2]);
  const { mode } = site;
  site.hits++;
  if (mode === 'down') { res.statusCode = 503; res.end(); return true; }
  if (mode === 'tampered' && path.endsWith('.js')) { res.setHeader('Content-Type', 'text/javascript'); res.end('window.__pwned = 1'); return true; }
  return false;
};
await serve('dist-e2e', 4273);
await serve('dist-e2e-cdn', 4275); // last, because Playwright waits for this one
