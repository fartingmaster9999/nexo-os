import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The service worker template, run against stand-ins, for faults a real browser cannot stage. */
const template = readFileSync('delivery/sw.template.js', 'utf8');
const SCOPE = 'https://os.example/';
const CDN = 'https://cdn.example/x@1.0.0/dist/';
const hash = (s: string) => `sha384-${createHash('sha384').update(s).digest('base64')}`;
const RELEASE = { id: '1.0.0-abc', cdnBase: CDN, extras: { 'favicon.svg': hash('icon') }, files: { 'assets/a.js': hash('a'), 'assets/s.css': hash('s'), 'assets/f.woff2': hash('f'), 'assets/odd.bin': hash('o') } };
const BODIES: Record<string, string> = { 'favicon.svg': 'icon', 'assets/a.js': 'a', 'assets/s.css': 's', 'assets/f.woff2': 'f', 'assets/odd.bin': 'o', '': '<meta name="nexo-release" content="1.0.0-abc" />' };

type Handler = (event: Record<string, unknown>) => unknown;
type Net = (url: string, init?: RequestInit) => Promise<Response>;
function boot(net: Net) {
  const stores = new Map<string, Map<string, Response>>();
  const handlers: Record<string, Handler> = {};
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (k: string) => stores.delete(k),
    open: async (k: string) => {
      if (!stores.has(k)) stores.set(k, new Map());
      const store = stores.get(k)!;
      return { match: async (u: string) => store.get(u)?.clone(), put: async (u: string, r: Response) => void store.set(u, r), keys: async () => [...store.keys()].map((url) => ({ url })) };
    },
  };
  const self = {
    registration: { scope: SCOPE, installing: null }, skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(), matchAll: async () => [{ url: SCOPE }] },
    addEventListener: (type: string, fn: Handler) => { handlers[type] = fn; },
  };
  const calls: string[] = [];
  const fetch: Net = (url, init) => { calls.push(String(url)); return net(String(url), init); };
  new Function('self', 'caches', 'fetch', template.replace('/*RELEASE*/ null', JSON.stringify(RELEASE)))(self, caches, fetch);
  const send = async (type: string, event: Record<string, unknown> = {}) => { let work: unknown; handlers[type]!({ waitUntil: (p: unknown) => { work = p; }, ...event }); await work; };
  const get = async (url: string, mode = 'cors', method = 'GET') => { let answer: Promise<Response> | undefined; handlers.fetch!({ request: { url, mode, method }, respondWith: (p: Promise<Response>) => { answer = p; } }); return answer; };
  return { stores, self, calls, send, get };
}
const good: Net = async (url) => new Response(BODIES[url.replace(CDN, '').replace(SCOPE, '').split('?')[0]!], { headers: { 'Content-Type': 'application/x-upstream' } });
/** Rejects when its signal does, as a stalled connection would. */
const stalled: Net = (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('timed out'))));

describe('service worker', () => {
  // AbortSignal.timeout is outside fake timers, so give it one that is not.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('installs only a complete release', async () => {
    const sw = boot(good);
    await sw.send('install');
    expect([...sw.stores.values()][0]!.size).toBe(6);
    for (const missing of Object.keys(BODIES)) {
      const bad = boot(async (url, init) => (url.replace(CDN, '').replace(SCOPE, '') === missing ? new Response('no', { status: 503 }) : good(url, init)));
      await expect(bad.send('install'), `without ${missing || 'the page'}`).rejects.toThrow(/503/);
    }
  });

  it('discards a saved copy that turns out to be incomplete, so the next attempt can succeed', async () => {
    const sw = boot(good);
    // Entries that vanish after being written, as in a WebKit private window.
    let lossy = true;
    const set = Map.prototype.set;
    const spy = vi.spyOn(Map.prototype, 'set').mockImplementation(function (this: Map<unknown, unknown>, k, v) { return lossy && k === `${SCOPE}assets/a.js` ? this : set.call(this, k, v); });
    await expect(sw.send('install')).rejects.toThrow('Not saved: assets/a.js');
    expect(sw.stores.size).toBe(0);
    lossy = false;
    await sw.send('install');
    spy.mockRestore();
    expect([...sw.stores.values()][0]!.size).toBe(6);
  });

  it('does not fail while it is still writing', async () => {
    let finish = () => {};
    const sw = boot(async (url, init) => {
      if (url.endsWith('a.js')) return new Response('no', { status: 503 });
      if (url.endsWith('odd.bin')) await new Promise<void>((resolve) => { finish = resolve; });
      return good(url, init);
    });
    let failed = false;
    const install = sw.send('install').catch(() => { failed = true; });
    await vi.advanceTimersByTimeAsync(100);
    expect(failed).toBe(false);
    finish();
    await install;
    expect(failed).toBe(true);
    expect([...sw.stores.values()][0]!.has(`${SCOPE}assets/odd.bin`)).toBe(true);
  });

  it('gives up on a stalled server instead of waiting forever', async () => {
    const sw = boot(stalled);
    const install = expect(sw.send('install')).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(15_000);
    await install;
  });

  it('tries this server when the CDN stalls', async () => {
    const sw = boot((url, init) => (url.startsWith(CDN) ? stalled(url, init) : good(url, init)));
    const answer = sw.get(`${CDN}assets/a.js`);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await (await answer)!.text()).toBe('a');
    expect(sw.calls).toEqual([`${CDN}assets/a.js`, `${SCOPE}assets/a.js`]);
  });

  it.each([['another release', '<meta name="nexo-release" content="2.0.0-zzz" />'], ['no release', '<p>captive portal</p>']])('refuses a page from %s', async (_name, html) => {
    const sw = boot(async (url, init) => (url === SCOPE ? new Response(html) : good(url, init)));
    await expect(sw.send('install')).rejects.toThrow(/release/);
  });

  it('answers predictably when even the saved page is gone', async () => {
    const down = boot(async () => new Response('busy', { status: 503 }));
    expect((await (await down.get(SCOPE, 'navigate'))!).status).toBe(503);
    const dead = boot(stalled);
    const answer = dead.get(`${SCOPE}index.html`, 'navigate');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await (await answer)!.text()).toContain('could not be reached');
  });

  it('uses the right type for known files and keeps the server’s for others', async () => {
    const sw = boot(good);
    const type = async (file: string) => (await (await sw.get(SCOPE + file))!).headers.get('Content-Type');
    expect(await type('assets/a.js')).toBe('text/javascript');
    expect(await type('assets/f.woff2')).toBe('font/woff2');
    expect(await type('assets/odd.bin')).toBe('application/x-upstream');
  });

  it.each(['__proto__', 'constructor', 'toString', 'assets/__proto__', 'hasOwnProperty?x', 'assets/%2e%2e/a.js', ''])('leaves the path "%s" alone', async (path) => {
    const sw = boot(good);
    expect(await sw.get(SCOPE + path)).toBeUndefined();
    expect(await sw.get(CDN + path)).toBeUndefined();
  });
  it('ignores other methods and other sites', async () => {
    const sw = boot(good);
    expect(await sw.get(`${SCOPE}assets/a.js`, 'cors', 'POST')).toBeUndefined();
    expect(await sw.get('https://elsewhere.example/assets/a.js')).toBeUndefined();
  });

  it.each([null, undefined, 'activate', 'warm', 42, [], {}, { type: 'other' }, { type: { toString: 1 } }])('ignores the message %j', async (data) => {
    const sw = boot(good);
    await sw.send('message', { data });
    expect(sw.self.skipWaiting).not.toHaveBeenCalled();
  });
  it('accepts "activate" without a reply port', async () => {
    const sw = boot(good);
    await sw.send('message', { data: { type: 'activate' }, ports: [] });
    expect(sw.self.skipWaiting).toHaveBeenCalledOnce();
  });

  it('removes only its own old caches, and none while a newer release is arriving', async () => {
    const sw = boot(good);
    for (const key of ['nexo-os:/:old', 'nexo-os:/other/:x', 'someone-elses']) sw.stores.set(key, new Map());
    sw.stores.set('nexo-os:/:1.0.0-abc', new Map());
    sw.self.registration.installing = {} as never;
    await sw.send('activate');
    expect(sw.stores.size).toBe(4);
    sw.self.registration.installing = null;
    await sw.send('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['nexo-os:/:1.0.0-abc', 'nexo-os:/other/:x', 'someone-elses']);
  });
});
