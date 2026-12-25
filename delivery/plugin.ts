import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { headerRules, pagePolicy, toHeadersFile } from './headers.ts';

const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const sha = (algorithm: string, data: string | Uint8Array) => createHash(algorithm).update(data).digest('base64');
const integrity = (data: string | Uint8Array) => `sha384-${sha('sha384', data)}`;
const hex = (data: string) => createHash('sha256').update(data).digest('hex');
const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Hash everything in public/. Hidden files have no business there and are the likeliest leak. */
function publicFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!dir || !existsSync(dir)) return out;
  for (const item of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (item.name.startsWith('.')) throw new Error(`Refusing to publish the hidden file public/${item.name}`);
    if (!item.isFile()) continue;
    const path = join(item.parentPath, item.name);
    out[relative(dir, path).replaceAll('\\', '/')] = integrity(readFileSync(path));
  }
  return out;
}

export interface DeliveryOptions { version: string; cdnBase: string | null }

/**
 * Finishes a build for delivery:
 *  - hashes every file and writes `release.json`;
 *  - generates `sw.js`, which keeps one complete, verified release for offline use;
 *  - in CDN mode, points index.html at the CDN with integrity metadata and a local fallback;
 *  - writes one security policy into index.html and the matching `_headers`.
 */
export function nexoDelivery({ version, cdnBase }: DeliveryOptions): Plugin {
  let publicDir = '';
  return {
    name: 'nexo-delivery',
    apply: 'build',
    enforce: 'post',
    configResolved(config) { publicDir = config.publicDir; },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files: Record<string, { integrity: string; bytes: number }> = {};
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
        for (const [name, item] of Object.entries(bundle)) {
          if (!name.startsWith('assets/')) continue;
          const data = item.type === 'chunk' ? item.code : item.source;
          files[name] = { integrity: integrity(data), bytes: Buffer.byteLength(data) };
        }

        // Core: the entry and everything it imports statically, in one deterministic order.
        const entry = chunks.find((c) => c.isEntry)!;
        const core = [entry.fileName];
        for (const name of core) for (const dep of chunks.find((c) => c.fileName === name)!.imports) if (!core.includes(dep)) core.push(dep);
        const lazy: Record<string, string> = {};
        for (const chunk of chunks.filter((c) => !core.includes(c.fileName))) {
          const [, app, part] = chunk.facadeModuleId?.replaceAll('\\', '/').match(/\/src\/(?:apps\/([^/]+)\/|(parts\/[^/.]+)\.)/) ?? [];
          const id = app ?? part;
          // The CDN fallback runs a lazy file from another server against the core already running.
          // That is only sound if nothing outside the core is shared.
          if (!id || lazy[id] || chunk.imports.some((dep) => !core.includes(dep)) || chunk.dynamicImports.length) this.error(`${chunk.fileName} must be a single app or part that imports only core files`);
          lazy[id] = chunk.fileName;
        }
        const styles = Object.keys(files).filter((name) => name.endsWith('.css'));
        // A stylesheet loaded later, by Vite's own helper, would not carry a hash.
        if (styles.length !== 1) this.error(`Expected one stylesheet, found ${styles.length}`);
        const css = styles[0]!;

        const page = bundle['index.html'];
        if (page?.type !== 'asset') this.error('index.html was not emitted');
        let html = String(page.source).replace(/\s*<script type="module"[^>]*><\/script>/g, '').replace(/\s*<link rel="(stylesheet|modulepreload)"[^>]*>/g, '');
        const emit = (fileName: string, source: string) => { this.emitFile({ type: 'asset', fileName, source }); return integrity(source); };
        const extras = publicFiles(publicDir);
        const hashes: string[] = [];
        let tags: string;
        if (cdnBase) {
          const js = Object.keys(files).filter((name) => name.endsWith('.js')).sort();
          const probe = readFileSync(here('./integrity-probe.js'), 'utf8');
          extras['integrity-probe.js'] = emit('integrity-probe.js', probe);
          const fallback = (file: string) => `./${file}?origin`;
          const map = JSON.stringify({
            // Names for src/lib/load-module.ts, which cannot know file names while they are being built.
            imports: Object.fromEntries(Object.entries(sorted(lazy)).flatMap(([id, file]) => [[`nexo-cdn/${id}`, cdnBase + file], [`nexo-origin/${id}`, fallback(file)]])),
            // A lazy file from this server, inside a page running from the CDN, uses that page's core.
            scopes: Object.fromEntries(Object.values(sorted(lazy)).map((file) => [fallback(file), Object.fromEntries(core.map((c) => [`./${c}`, cdnBase + c]))])),
            // Checked for every module imported directly. Links need the hash themselves: see load-module.ts.
            integrity: Object.fromEntries([
              ...js.flatMap((file) => [[cdnBase + file, files[file]!.integrity], [`./${file}`, files[file]!.integrity]]),
              ...Object.values(sorted(lazy)).map((file) => [fallback(file), files[file]!.integrity]),
              ['./integrity-probe.js', integrity('not the probe')],
            ]),
          });
          hashes.push(`sha256-${sha('sha256', map)}`);
          const loader = readFileSync(here('./cdn-loader.js'), 'utf8');
          const loaderName = `cdn-loader-${hex(loader).slice(0, 8)}.js`;
          extras[loaderName] = emit(loaderName, loader);
          tags = `<link rel="preconnect" href="${new URL(cdnBase).origin}" crossorigin>
    <script type="importmap">${map}</script>
    <script defer src="./${loaderName}" data-base="${cdnBase}" data-entry="${entry.fileName}" data-core="${core.join(' ')}" data-css="${css}" data-css-integrity="${files[css]!.integrity}"></script>`;
        } else {
          tags = `<link rel="stylesheet" crossorigin href="./${css}">
${core.slice(1).map((file) => `    <link rel="modulepreload" crossorigin href="./${file}">\n`).join('')}    <script type="module" crossorigin src="./${entry.fileName}"></script>`;
        }

        const policy = pagePolicy(cdnBase, hashes);
        const rules = headerRules(cdnBase, policy, Object.keys(files).sort());
        html = html
          .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
          .replace('</head>', () => `  ${tags}\n  </head>`);
        const worker = readFileSync(here('./sw.template.js'), 'utf8');
        const hashed = sorted(Object.fromEntries(Object.entries(files).map(([f, v]) => [f, v.integrity])));
        // Any change to anything that ships makes a new release, so page and worker can be matched.
        const id = `${version}-${hex(JSON.stringify([html, hashed, sorted(extras), worker])).slice(0, 16)}`;
        page.source = html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta name="nexo-release" content="${id}" />`);
        emit('sw.js', worker.replace('/*RELEASE*/ null', () => JSON.stringify({ id, cdnBase, extras: sorted(extras), files: hashed })));
        emit('_headers', toHeadersFile(rules));
        emit('release.json', JSON.stringify({ name: 'NexoOS', version, id, cdnBase, core: [...core, css], files: sorted(files), extras: sorted(extras), headers: rules }, null, 2) + '\n');
      },
    },
  };
}
