/**
 * Builds NexoOS four times, then serves it:
 *   4273  the normal build
 *   4274  a stand-in CDN. Each page origin has its own switch between up and several kinds of broken
 *   4275  the origin for the CDN build
 *   4276  the stand-in CDN's folder for the next release
 * The -next builds are a second release, which the upgrade tests deploy over the first.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { build, mergeConfig } from 'vite';
import { nexoConfig } from '../../delivery/config.ts';
import { serve } from './site.mjs';

const make = (outDir, version, cdnBase = null) =>
  build(mergeConfig(nexoConfig({ version, cdnBase }), { configFile: false, logLevel: 'warn', build: { outDir, emptyOutDir: true } }));
// One after the other: Vite locks a project while it builds.
await make('dist-e2e', '0.0.1');
await make('dist-e2e-next', '0.0.2');
await make('dist-e2e-cdn', '0.0.1', 'http://127.0.0.1:4274/');
await make('dist-e2e-cdn-next', '0.0.2', 'http://127.0.0.1:4276/');
const next = Object.fromEntries(readdirSync('dist-e2e-cdn-next/assets').map((file) => [file.replace(/-[\w-]{8}\./, '.'), file]));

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
  const file = path.split('/').at(-1);
  const type = path.endsWith('.css') ? 'text/css' : 'text/javascript';
  if (mode === 'missing') { res.statusCode = 404; res.end('Not found'); return true; }
  // A login or error page that claims to be fine, first honestly labelled and then not.
  if (mode === 'html' || mode === 'disguised') { res.setHeader('Content-Type', mode === 'html' ? 'text/html' : type); res.end('<!doctype html><p>Sign in to continue</p>'); return true; }
  if (mode === 'truncated') { res.setHeader('Content-Type', type); res.end(readFileSync(`dist-e2e-cdn${path}`).subarray(0, -20)); return true; }
  // The same file as the next release has it: good code, but not the code this page was built with.
  if (mode === 'other-release') { res.setHeader('Content-Type', type); res.end(Buffer.concat([readFileSync(`dist-e2e-cdn-next/assets/${next[file.replace(/-[\w-]{8}\./, '.')]}`), Buffer.from('\n')])); return true; }
  if (mode === 'down') { res.statusCode = 503; res.end(); return true; }
  if (mode === 'tampered' && path.endsWith('.js')) { res.setHeader('Content-Type', 'text/javascript'); res.end('window.__pwned = 1'); return true; }
  return false;
};
const cdnNext = await serve('dist-e2e-cdn-next', 4276);
cdnNext.intercept = (_path, _req, res) => { res.setHeader('Access-Control-Allow-Origin', '*'); return false; };
await serve('dist-e2e', 4273);
await serve('dist-e2e-cdn', 4275); // last, because Playwright waits for this one
