/**
 * Security headers for a build. The page's own policy also goes into index.html as a meta tag, so
 * hosts that cannot set headers still get most of it. `frame-ancestors` only works as a header.
 */
export interface HeaderRule { path: string; headers: Record<string, string> }

/** `cdnBase` ends in a slash, so the policy covers that one pinned release and nothing beside it. */
export function pagePolicy(cdnBase: string | null, scriptHashes: string[] = []): string {
  const cdn = cdnBase ? ` ${cdnBase}` : '';
  return [
    `default-src 'none'`,
    `script-src 'self'${cdn}${scriptHashes.map((h) => ` '${h}'`).join('')}`,
    // xterm.js and React set inline styles at runtime. Styles cannot run script.
    `style-src 'self'${cdn} 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self'`,
    `connect-src 'self'`,
    `worker-src 'self'`,
    // The Browser app shows https sites in a sandboxed frame.
    `frame-src https:`,
    `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`,
  ].join('; ');
}

/** The service worker runs under the policy of its own response, and it is what fetches the CDN. */
const workerPolicy = (cdnBase: string | null) => `default-src 'none'; script-src 'self'; connect-src 'self'${cdnBase ? ` ${cdnBase}` : ''}`;

const FOREVER = { 'Cache-Control': 'public, max-age=31536000, immutable' };
/** Cloudflare ignores everything after its hundredth rule. */
const MAX_RULES = 100;

/**
 * `assets` are the hashed files of this build. Each gets a rule of its own, because a rule for the
 * whole folder also covers files that are not there, and browsers would keep that 404 for a year.
 */
export function headerRules(cdnBase: string | null, policy: string, assets: string[]): HeaderRule[] {
  if (assets.length > MAX_RULES - 5) throw new Error(`${assets.length} files need more header rules than hosts accept`);
  const page = { 'Content-Security-Policy': `${policy}; frame-ancestors 'none'`, 'Cache-Control': 'no-cache' };
  return [
    {
      path: '/*',
      headers: {
        // This host only. Adding includeSubDomains or preload affects names NexoOS knows nothing about.
        'Strict-Transport-Security': 'max-age=31536000',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), fullscreen=(self), clipboard-read=(self), clipboard-write=(self)',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Origin-Agent-Cluster': '?1',
      },
    },
    { path: '/', headers: page },
    { path: '/index.html', headers: page },
    { path: '/sw.js', headers: { 'Content-Security-Policy': workerPolicy(cdnBase), 'Cache-Control': 'no-cache' } },
    { path: '/release.json', headers: { 'Cache-Control': 'no-cache' } },
    ...assets.map((file) => ({ path: `/${file}`, headers: FOREVER })),
  ];
}

/** Everything that applies to one path. No two rules set the same header for the same path. */
export function headersFor(rules: HeaderRule[], path: string): Record<string, string> {
  const hit = (rule: string) => (rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : path === rule);
  return Object.assign({}, ...rules.filter((r) => hit(r.path)).map((r) => r.headers));
}

/** The `_headers` file read by Cloudflare Pages and Netlify. */
export const toHeadersFile = (rules: HeaderRule[]): string =>
  rules.map((r) => `${r.path}\n${Object.entries(r.headers).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`).join('\n');

/**
 * nginx `location` blocks. Each repeats the shared headers, because nginx does not merge them. One
 * block is enough for all hashed files: without `always`, nginx leaves the header off a 404.
 */
export function toNginx(rules: HeaderRule[]): string {
  const lines = (path: string) => Object.entries(headersFor(rules, path)).map(([k, v]) => `  add_header ${k} "${v.replaceAll('"', '\\"')}" always;`).join('\n');
  const exact = rules.map((r) => r.path).filter((p) => !p.endsWith('*') && !p.startsWith('/assets/'));
  return [
    ...exact.map((p) => `location = ${p} {\n${lines(p)}\n${p === '/' ? '  try_files /index.html =404;\n' : ''}}`),
    `location /assets/ {\n${lines('/assets/')}\n  add_header Cache-Control "${FOREVER['Cache-Control']}";\n  try_files $uri =404;\n}`,
    `location / {\n${lines('/other')}\n  try_files $uri =404;\n}`,
  ].join('\n\n') + '\n';
}
