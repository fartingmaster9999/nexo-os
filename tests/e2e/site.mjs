/** A small static host that sends exactly the headers a build asks for, and can be made to fail. */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headersFor } from '../../delivery/headers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };

/**
 * `site.dir` can be swapped to deploy another build. `site.intercept(path, req, res)` may answer a
 * request itself by returning true, or never answer it at all.
 */
export async function serve(dir, port = 0) {
  const site = { dir, intercept: () => false, hits: [], url: '', close: () => undefined };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/__ready') return res.end('ok');
    site.hits.push(path);
    if (site.intercept(path, req, res)) return;
    const base = join(root, site.dir);
    try {
      const { headers } = JSON.parse(await readFile(join(base, 'release.json'), 'utf8'));
      const file = normalize(path === '/' ? '/index.html' : path);
      const body = await readFile(join(base, file));
      for (const [name, value] of Object.entries(headersFor(headers, path))) res.setHeader(name, value);
      res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      res.end(body);
    } catch {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  site.url = `http://127.0.0.1:${server.address().port}/`;
  site.close = () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); };
  return site;
}
