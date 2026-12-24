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
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (local) return url.href;
  if (url.protocol !== 'https:') throw new Error(`CDN base must use https: ${base}`);
  if (!PINNED.test(url.pathname)) throw new Error(`CDN base must be pinned to an exact version or full commit SHA, not a branch or range: ${base}`);
  return url.href;
}
