import { describe, expect, it } from 'vitest';
import { resolveCdnBase } from '../../delivery/cdn-base';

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
});
