import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headerRules, headersFor, pagePolicy } from '../../delivery/headers';
import { vercelConfig, vercelOutput } from '../../delivery/vercel';

const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')) as ReturnType<typeof vercelConfig>;
/** Vercel's pattern syntax, as far as vercel.json uses it. */
const matches = (source: string, path: string) => new RegExp(`^${source.replace(/:\w+/, '').replaceAll('.html', '\\.html').replaceAll('.js', '\\.js')}$`).test(path);
const CDN = 'https://cdn.jsdelivr.net/gh/o/r@v1.2.3/dist/';
const PATHS = ['/', '/index.html', '/sw.js', '/release.json', '/favicon.svg', '/third-party-notices.txt', '/assets/index-1a2b3c4d.js', '/assets/a.woff2'];
const redirected = (path: string) => config.redirects.some((r) => matches(r.source, path));

describe('vercel.json', () => {
  it('is up to date', () => expect(config).toEqual(vercelConfig()));

  it('sends every path the headers the build asks for, and none twice', () => {
    const rules = headerRules(null, pagePolicy(null));
    for (const path of PATHS) {
      const sent = config.headers.filter((h) => matches(h.source, path)).flatMap((h) => h.headers);
      expect(new Set(sent.map((h) => h.key)).size, path).toBe(sent.length);
      expect(Object.fromEntries(sent.map((h) => [h.key, h.value])), path).toEqual(headersFor(rules, path));
    }
  });

  it('never sends a file, or a missing file, to the desktop', () => {
    for (const path of ['/', '/index.html', '/sw.js', '/release.json', '/favicon.svg', '/assets/index-1a2b3c4d.js', '/assets/missing', '/assets/a/b', '/missing.js', '/a/b/missing.css', '/.well-known/security.txt', '/_vercel/anything']) expect(redirected(path), path).toBe(false);
  });

  it('sends any other address to the desktop with a temporary redirect, never a rewrite', () => {
    for (const path of ['/files', '/files/', '/files/documents/notes', '/assetsfoo', '/_headers']) expect(redirected(path), path).toBe(true);
    expect(config.redirects).toEqual([expect.objectContaining({ destination: '/', permanent: false })]);
    expect(config).not.toHaveProperty('rewrites');
  });

  it('builds the self-hosted version, and deploys only when a person does it', () => {
    expect(config).toMatchObject({ buildCommand: 'npm run build', outputDirectory: 'dist', git: { deploymentEnabled: false } });
    for (const key of ['functions', 'crons', 'env', 'build', 'routes']) expect(config).not.toHaveProperty(key);
    expect(JSON.stringify(config)).not.toMatch(/jsdelivr|includeSubDomains|preload/i);
  });
});

describe('a release prepared for Vercel', () => {
  const rules = headerRules(CDN, pagePolicy(CDN, ['sha256-x']));
  const { routes } = vercelOutput(rules) as { routes: { src?: string; handle?: string; status?: number; headers?: Record<string, string> }[] };
  const hit = routes.findIndex((r) => r.handle === 'hit');
  const answer = (path: string, exists: boolean) => routes.filter((r, i) => r.src && new RegExp(r.src).test(path) && (i < hit || exists));

  it('sends every file the headers from its own release.json, and none twice', () => {
    for (const path of PATHS) {
      const sent = answer(path, true);
      expect(sent.some((r) => r.status), path).toBe(false);
      expect(sent.flatMap((r) => Object.keys(r.headers!)).length, path).toBe(Object.keys(headersFor(rules, path)).length);
      expect(Object.assign({}, ...sent.map((r) => r.headers)), path).toEqual(headersFor(rules, path));
    }
  });
  it('does not let browsers remember a missing file', () => {
    const headers = Object.assign({}, ...answer('/assets/gone-1a2b3c4d.js', false).map((r) => r.headers)) as Record<string, string>;
    expect(headers).not.toHaveProperty('Cache-Control');
    expect(headers).toHaveProperty('X-Content-Type-Options', 'nosniff');
  });
  it('treats other addresses exactly as vercel.json does', () => {
    for (const path of [...PATHS, '/files', '/files/a/', '/_headers', '/assets/missing', '/missing.js', '/a/b.css', '/_vercel/x']) expect(routes[0]!.status === 307 && new RegExp(routes[0]!.src!).test(path), path).toBe(redirected(path));
  });
});
