const PINNED = /@(v?\d+\.\d+\.\d+(-[\w.]+)?|[0-9a-f]{40})\//;

/**
 * Validate and expand the configured CDN base. Remote bases must be HTTPS and pinned to an exact
 * version or full commit: a moving ref like @main could change code under users' feet, and would
 * no longer match the integrity hashes baked into index.html.
 */
export function resolveCdnBase(template: string | undefined, version: string): string | null {
  if (!template) return null;
  const base = template.replaceAll('{version}', version).replace(/\/*$/, '/');
  const url = new URL(base);
  // The base is matched as a prefix and written into a security policy, so it must be a plain path.
  if (url.username || url.password || url.search || url.hash || /[\s;,'"<>]/.test(base)) throw new Error(`CDN base must be a plain URL: ${base}`);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (local) return url.href;
  if (url.protocol !== 'https:') throw new Error(`CDN base must use https: ${base}`);
  if (!PINNED.test(url.pathname)) throw new Error(`CDN base must be pinned to an exact version or full commit SHA, not a branch or range: ${base}`);
  return url.href;
}

/** The stricter rule for anything that will be published: https, public, and this exact version. */
export function resolveReleaseCdnBase(template: string | undefined, version: string): string {
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error(`Not an exact version: ${version}`);
  const base = resolveCdnBase(template, version);
  if (!base) throw new Error('package.json has no nexo.cdnBase');
  const url = new URL(base);
  // Requiring a dotted, non-numeric name also rules out localhost, bare hosts and IP addresses.
  if (url.protocol !== 'https:' || url.port || !/\.[a-z][a-z-]*$/i.test(url.hostname) || /\.(localhost|local|internal|test)$/i.test(url.hostname)) {
    throw new Error(`A release needs a public https CDN: ${base}`);
  }
  if (!url.pathname.includes(`@v${version}/`) && !url.pathname.includes(`@${version}/`)) throw new Error(`CDN base is not pinned to version ${version}: ${base}`);
  if (!url.pathname.endsWith('/dist/')) throw new Error(`CDN base must end in /dist/: ${base}`);
  return base;
}
