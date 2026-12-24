/**
 * Builds NexoOS twice and serves it three ways:
 *   4273  the normal build
 *   4274  a stand-in CDN, which tests can switch between up, down and tampered
 *   4275  the origin for the CDN build
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const vite = join(root, 'node_modules/vite/bin/vite.js');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const build = (outDir, env = {}) => new Promise((resolve, reject) => {
  spawn(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit', env: { ...process.env, NEXO_CDN_BASE: '', ...env } })
    .on('exit', (code) => (code ? reject(new Error(`build failed: ${code}`)) : resolve()));
});

function serve(port, dir, handle = () => false) {
  createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/__ready') return res.end('ok');
    if (handle(path, req, res)) return;
    try {
      const file = normalize(path === '/' ? '/index.html' : path);
      const body = await readFile(join(root, dir, file));
      res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      res.end(res.tampered && file.endsWith('.js') ? Buffer.concat([body, Buffer.from('\nwindow.__pwned=1')]) : body);
    } catch {
      res.statusCode = 404;
      res.end('not found');
    }
  }).listen(port, '127.0.0.1');
}

// One after the other: Vite locks a project while it builds.
await build('dist-e2e');
await build('dist-e2e-cdn', { NEXO_CDN_BASE: 'http://127.0.0.1:4274/' });

let mode = 'up';
let hits = 0;
serve(4273, 'dist-e2e');
serve(4274, 'dist-e2e-cdn', (path, _req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (path.startsWith('/__mode/')) { mode = path.slice(8); hits = 0; res.end(mode); return true; }
  if (path === '/__hits') { res.end(String(hits)); return true; }
  hits++;
  if (mode === 'down') { res.statusCode = 503; res.end(); return true; }
  res.tampered = mode === 'tampered';
  return false;
});
serve(4275, 'dist-e2e-cdn');
