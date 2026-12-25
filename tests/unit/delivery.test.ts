import { describe, expect, it } from 'vitest';
import { resolveCdnBase, resolveReleaseCdnBase } from '../../delivery/cdn-base';
import { headerRules, headersFor, pagePolicy, toHeadersFile, toNginx } from '../../delivery/headers';

describe('CDN base', () => {
  it('expands the version and normalizes the slash', () => {
    expect(resolveCdnBase('https://cdn.jsdelivr.net/gh/o/r@v{version}/dist', '1.2.3')).toBe('https://cdn.jsdelivr.net/gh/o/r@v1.2.3/dist/');
    expect(resolveCdnBase(undefined, '1.0.0')).toBeNull();
    expect(resolveCdnBase('http://127.0.0.1:9/x/', '1.0.0')).toBe('http://127.0.0.1:9/x/');
  });
  it.each(['main', 'latest', '1', 'v1.2', '1.x', 'abc1234'])('refuses the moving or ambiguous ref @%s', (ref) => {
    expect(() => resolveCdnBase(`https://cdn.jsdelivr.net/gh/o/r@${ref}/dist/`, '1.0.0')).toThrow(/pinned/);
  });
  it('refuses plain http and unpinned paths', () => {
    expect(() => resolveCdnBase('http://cdn.example/r@1.0.0/', '1.0.0')).toThrow(/https/);
    expect(() => resolveCdnBase('https://cdn.jsdelivr.net/gh/o/r/dist/', '1.0.0')).toThrow(/pinned/);
  });
  it.each(['https://u:p@cdn.example/r@1.0.0/', 'https://cdn.example/r@1.0.0/?x', 'https://cdn.example/r@1.0.0/#x', "https://cdn.example/r@1.0.0/ 'unsafe-eval'/", 'https://cdn.example/r@1.0.0/;script-src *'])('refuses %s, which could change the security policy', (base) => {
    expect(() => resolveCdnBase(base, '1.0.0')).toThrow();
  });
});

describe('CDN base for a release', () => {
  const good = 'https://cdn.jsdelivr.net/gh/o/r@v{version}/dist/';
  it('accepts the public, exactly pinned address', () => {
    expect(resolveReleaseCdnBase(good, '1.2.3')).toBe('https://cdn.jsdelivr.net/gh/o/r@v1.2.3/dist/');
  });
  it.each([
    ['localhost', 'https://localhost/r@v{version}/dist/'], ['a loopback address', 'http://127.0.0.1:4274/r@v{version}/dist/'], ['any IP address', 'https://10.0.0.5/r@v{version}/dist/'],
    ['an IPv6 address', 'https://[::1]/r@v{version}/dist/'], ['a bare host', 'https://cdn/r@v{version}/dist/'], ['a local name', 'https://cdn.local/r@v{version}/dist/'], ['a port', 'https://cdn.example.com:8443/r@v{version}/dist/'],
    ['http', 'http://cdn.jsdelivr.net/gh/o/r@v{version}/dist/'], ['another version', 'https://cdn.jsdelivr.net/gh/o/r@v9.9.9/dist/'], ['a longer version', 'https://cdn.jsdelivr.net/gh/o/r@v{version}-beta/dist/'],
    ['a commit', `https://cdn.jsdelivr.net/gh/o/r@${'a'.repeat(40)}/dist/`], ['a branch', 'https://cdn.jsdelivr.net/gh/o/r@main/dist/'], ['another folder', 'https://cdn.jsdelivr.net/gh/o/r@v{version}/'],
    ['nothing', ''], ['a missing value', undefined],
  ])('refuses %s', (_name, base) => { expect(() => resolveReleaseCdnBase(base, '1.2.3')).toThrow(); });
  it.each(['1.2', 'v1.2.3', '^1.2.3', 'latest', '1.2.3/../x'])('refuses the version %s', (v) => { expect(() => resolveReleaseCdnBase(good, v)).toThrow(/version/); });
});

describe('security headers', () => {
  const CDN = 'https://cdn.jsdelivr.net/gh/o/r@v1.2.3/dist/';
  const FILES = ['assets/a.js', 'assets/b.css'];
  const directives = (policy: string) => Object.fromEntries(policy.split('; ').map((d) => { const [name, ...values] = d.split(' '); return [name!, values]; }));

  it('allows the CDN only for scripts and styles, and only its pinned folder', () => {
    const csp = directives(pagePolicy(CDN, ['sha256-x']));
    expect(csp['default-src']).toEqual(["'none'"]);
    expect(csp['script-src']).toEqual(["'self'", CDN, "'sha256-x'"]);
    const using = Object.entries(csp).filter(([, values]) => values.some((v) => v.includes('jsdelivr'))).map(([name]) => name);
    expect(using).toEqual(['script-src', 'style-src']);
    expect(Object.values(csp).flat().filter((v) => v.includes('jsdelivr')).every((v) => v === CDN)).toBe(true);
    expect(csp['frame-src']).toEqual(['https:']);
  });
  it('never allows inline or evaluated script', () => {
    for (const base of [null, CDN]) expect(pagePolicy(base)).not.toMatch(/script-src[^;]*unsafe|unsafe-eval|script-src[^;]*(blob|data):/);
  });
  it('sends frame-ancestors as a header, and the same policy as the page otherwise', () => {
    const policy = pagePolicy(CDN);
    expect(policy).not.toContain('frame-ancestors'); // browsers ignore it in a meta tag
    for (const path of ['/', '/index.html']) expect(headersFor(headerRules(CDN, policy, FILES), path)['Content-Security-Policy']).toBe(`${policy}; frame-ancestors 'none'`);
  });
  it('sets every header, never COEP, and nothing twice', () => {
    const rules = headerRules(CDN, pagePolicy(CDN), FILES);
    const page = headersFor(rules, '/');
    expect(Object.keys(page)).toEqual(expect.arrayContaining(['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy', 'Origin-Agent-Cluster']));
    expect(page['Strict-Transport-Security']).toBe('max-age=31536000');
    expect(JSON.stringify(rules)).not.toMatch(/Embedder/i);
    // Hosts join repeated headers with a comma, which would corrupt most of these.
    for (const path of ['/', '/index.html', '/sw.js', '/release.json', '/assets/a.js']) {
      const names = rules.filter((r) => (r.path.endsWith('*') ? path.startsWith(r.path.slice(0, -1)) : r.path === path)).flatMap((r) => Object.keys(r.headers));
      expect(new Set(names).size, path).toBe(names.length);
    }
  });
  it('lets browsers keep the files of this build, and never the answer that a file is missing', () => {
    const rules = headerRules(null, pagePolicy(null), FILES);
    for (const file of FILES) expect(headersFor(rules, `/${file}`)['Cache-Control']).toContain('immutable');
    for (const path of ['/assets/', '/assets/old.js', '/assets/a.js.map']) expect(headersFor(rules, path)).not.toHaveProperty('Cache-Control');
    // nginx has one block for the folder. Without "always" it adds the header only when the file is there.
    const block = /location \/assets\/ \{[^}]*\}/.exec(toNginx(rules))![0];
    expect(block).toMatch(/Cache-Control "[^"]*immutable";/);
    expect(block).toContain('try_files $uri =404;');
    expect(toNginx(rules)).not.toContain('a.js');
    expect(() => headerRules(null, '', Array.from({ length: 96 }, (_, i) => `assets/${i}.js`))).toThrow('96 files');
  });
  it('writes the same values for every host', () => {
    const rules = headerRules(CDN, pagePolicy(CDN), FILES);
    const [file, nginx] = [toHeadersFile(rules), toNginx(rules)];
    for (const value of Object.values(headersFor(rules, '/'))) { expect(file).toContain(`: ${value}\n`); expect(nginx).toContain(`"${value}" always;`); }
    expect(Math.max(...file.split('\n').map((l) => l.length))).toBeLessThan(2000); // Cloudflare's limit
  });
});
