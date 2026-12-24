import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const sha = (algorithm: string, data: string | Uint8Array) => createHash(algorithm).update(data).digest('base64');
const integrity = (data: string | Uint8Array) => `sha384-${sha('sha384', data)}`;

export interface DeliveryOptions { version: string; cdnBase: string | null }

/**
 * Finishes a build for delivery:
 *  - hashes every asset and writes `release.json`;
 *  - generates `sw.js`, the verified offline cache with CDN-to-origin fallback;
 *  - in CDN mode, points index.html at the CDN with integrity metadata and a local fallback;
 *  - adds a Content-Security-Policy matching exactly what was emitted.
 */
export function nexoDelivery({ version, cdnBase }: DeliveryOptions): Plugin {
  return {
    name: 'nexo-delivery',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files: Record<string, { integrity: string; bytes: number }> = {};
        const core = new Set<string>();
        for (const [name, item] of Object.entries(bundle)) {
          if (!name.startsWith('assets/') || name.endsWith('.map')) continue;
          const data = item.type === 'chunk' ? item.code : item.source;
          files[name] = { integrity: integrity(data), bytes: Buffer.byteLength(data) };
          if (item.type === 'chunk' && item.isEntry) {
            const visit = (chunk: string) => {
              if (core.has(chunk)) return;
              core.add(chunk);
              const node = bundle[chunk];
              if (node?.type === 'chunk') node.imports.forEach(visit);
            };
            visit(name);
          }
        }

        const page = bundle['index.html'];
        if (page?.type !== 'asset') this.error('index.html was not emitted');
        let html = String(page.source);
        for (const match of html.matchAll(/href="\.\/(assets\/[^"]+\.css)"/g)) core.add(match[1]!);

        const scripts = ["'self'"];
        const cdnOrigin = cdnBase ? new URL(cdnBase).origin : null;
        if (cdnBase) {
          const entry = html.match(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/)?.[1];
          const css = html.match(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/)?.[1];
          if (!entry || !css) this.error('Could not find the entry script and stylesheet in index.html');
          html = html
            .replace(/\s*<script type="module"[^>]*src="\.\/[^"]+"[^>]*><\/script>/g, '')
            .replace(/\s*<link rel="(stylesheet|modulepreload)"[^>]*href="\.\/assets[^"]+"[^>]*>/g, '');
          // Import-map integrity extends verification to every chunk, including lazily imported apps.
          const map = JSON.stringify({
            integrity: Object.fromEntries(Object.entries(files).filter(([f]) => f.endsWith('.js')).map(([f, v]) => [cdnBase + f, v.integrity])),
          });
          scripts.push(cdnOrigin!, `'sha256-${sha('sha256', map)}'`);
          const loader = readFileSync(here('./cdn-loader.js'), 'utf8');
          const loaderName = `cdn-loader-${createHash('sha256').update(loader).digest('hex').slice(0, 8)}.js`;
          this.emitFile({ type: 'asset', fileName: loaderName, source: loader });
          html = html.replace('</head>', `  <script type="importmap">${map}</script>\n    <script defer src="./${loaderName}" data-base="${cdnBase}" data-entry="${entry}" data-entry-integrity="${files[entry]!.integrity}" data-css="${css}" data-css-integrity="${files[css]!.integrity}"></script>\n  </head>`);
        }

        const cdn = cdnOrigin ? ` ${cdnOrigin}` : '';
        const policy = [
          `default-src 'self'${cdn}`, `script-src ${scripts.join(' ')}`,
          // xterm.js and React set inline styles at runtime.
          `style-src 'self'${cdn} 'unsafe-inline'`, `img-src 'self' data: blob:${cdn}`, `font-src 'self'${cdn}`,
          `connect-src 'self'${cdn}`, `worker-src 'self'`, `frame-src https:`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`,
        ].join('; ');
        html = html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
        page.source = html;

        const release = { name: 'NexoOS', version, cdnBase, core: [...core], files };
        this.emitFile({ type: 'asset', fileName: 'release.json', source: JSON.stringify(release, null, 2) });
        const id = `${version}-${createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12)}`;
        this.emitFile({
          type: 'asset', fileName: 'sw.js',
          source: readFileSync(here('./sw.template.js'), 'utf8').replace('/*RELEASE*/ null', JSON.stringify({ id, cdnBase, core: [...core], files: Object.fromEntries(Object.entries(files).map(([f, v]) => [f, v.integrity])) })),
        });
      },
    },
  };
}
