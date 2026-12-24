import { readFileSync } from 'node:fs';
import { expect, test as base, type Page } from '@playwright/test';
import { serve, type Site } from './site.mjs';

/** Every test deploys to its own server, so installs, upgrades and outages cannot affect each other. */
const test = base.extend<{ site: Site }>({
  site: async ({}, use) => { // oxlint-disable-line no-empty-pattern
    const site = await serve('dist-e2e');
    await use(site);
    await site.close();
  },
});
test.use({ serviceWorkers: 'allow' });

interface Release { id: string; files: Record<string, unknown>; extras: Record<string, unknown> }
const release = (dir: string) => JSON.parse(readFileSync(new URL(`../../${dir}/release.json`, import.meta.url), 'utf8')) as Release;
const size = (r: Release) => Object.keys(r.files).length + Object.keys(r.extras).length + 1;
const [V1, V2] = ['dist-e2e', 'dist-e2e-next'];

const dock = (page: Page) => page.getByRole('navigation', { name: 'Dock' });
const running = (page: Page) => page.evaluate(() => document.querySelector('meta[name=nexo-release]')?.getAttribute('content'));
const start = async (page: Page, url: string) => { await page.goto(url); await expect(dock(page)).toBeVisible(); };
const open = async (page: Page, name: string, id: string) => {
  await dock(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const w = page.locator(`.window[data-app="${id}"]`);
  await expect(w).toBeVisible();
  await expect(w.getByRole('status', { name: /^Loading/ })).toHaveCount(0);
  await expect(page.getByText('could not be downloaded')).toHaveCount(0);
};
const controlled = (page: Page) => expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), { timeout: 10_000 }).toBe('activated');
/** Files saved per release, keyed by release id. */
const saved = (page: Page) => page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (k) => [k.split(':').at(-1), (await (await caches.open(k)).keys()).length]))) as Record<string, number>);
const update = (page: Page) => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update().catch(() => undefined); });
const waiting = (page: Page) => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())!.waiting));
const settled = (page: Page) => page.evaluate(async () => !(await navigator.serviceWorker.getRegistration())!.installing);

test('taking control means every file is saved, and all of it works offline', async ({ page, context, site }) => {
  await start(page, site.url);
  await controlled(page);
  expect(await saved(page)).toEqual({ [release(V1).id]: size(release(V1)) });
  await context.setOffline(true);
  for (const path of ['', 'index.html', '?from=bookmark']) await start(page, site.url + path);
  for (const [name, id] of [['Files', 'files'], ['Terminal', 'terminal'], ['Notes', 'notes'], ['Settings', 'settings']] as const) await open(page, name, id);
  expect(await page.evaluate(async () => { await document.fonts.load('16px "JetBrains Mono"'); return document.fonts.check('16px "JetBrains Mono"'); })).toBe(true);
});

test('upgrade with an old tab open: the old release keeps working, then the new one takes over whole', async ({ page, context, site }) => {
  await start(page, site.url);
  await controlled(page);
  site.dir = V2; // the old release's files are now gone from the server
  await update(page);
  await expect.poll(() => waiting(page)).toBe(true);
  expect(await saved(page)).toEqual({ [release(V1).id]: size(release(V1)), [release(V2).id]: size(release(V2)) });
  // The old tab still opens apps it never loaded, and a reload does not mix releases.
  await open(page, 'Calculator', 'calculator');
  await page.reload();
  await expect(dock(page)).toBeVisible();
  expect(await running(page)).toBe(release(V1).id);
  await open(page, 'Arcade', 'arcade');
  await expect(page.getByText('A new version of NexoOS is ready').first()).toBeVisible();

  await page.close();
  const next = await context.newPage();
  await context.setOffline(true);
  await expect(async () => { await start(next, site.url); expect(await running(next)).toBe(release(V2).id); }).toPass({ timeout: 8000 });
  await open(next, 'Terminal', 'terminal');
  await expect.poll(() => saved(next)).toEqual({ [release(V2).id]: size(release(V2)) });
});

test('an interrupted update changes nothing, and resumes without starting over', async ({ page, context, site, browserName }) => {
  await start(page, site.url);
  await controlled(page);
  site.dir = V2;
  const last = Object.keys(release(V2).files).find((f) => f.includes('TerminalApp'))!;
  // The connection drops part way through one file.
  site.intercept = (path, _req, res) => { if (!path.endsWith(last)) return false; res.writeHead(200, { 'Content-Length': '99999' }); res.write('partial'); setTimeout(() => res.destroy(), 200); return true; };
  await update(page);
  await expect.poll(() => settled(page)).toBe(true);
  expect(await waiting(page)).toBe(false);
  expect((await saved(page))[release(V1).id]).toBe(size(release(V1)));
  await context.setOffline(true);
  await page.reload();
  await expect(dock(page)).toBeVisible();
  await open(page, 'Terminal', 'terminal');
  expect(await running(page)).toBe(release(V1).id);

  await context.setOffline(false);
  site.intercept = () => false;
  site.hits.length = 0;
  // WebKit loses the partial copy here, as in a private window. It notices, and starts clean.
  const attempts = browserName === 'webkit' ? 3 : 1;
  for (let i = 0; i < attempts && !(await waiting(page)); i++) {
    await update(page);
    await expect.poll(() => settled(page)).toBe(true);
  }
  expect(await waiting(page)).toBe(true);
  expect((await saved(page))[release(V2).id]).toBe(size(release(V2)));
  if (attempts === 1) expect(site.hits.filter((h) => h.startsWith('/assets/'))).toEqual([`/${last}`]);
});

test('an update downloads only the files that changed', async ({ page, site }) => {
  await start(page, site.url);
  await controlled(page);
  site.dir = V2;
  site.hits.length = 0;
  await update(page);
  await expect.poll(() => waiting(page)).toBe(true);
  const old = release(V1).files;
  const changed = Object.keys(release(V2).files).filter((f) => !(f in old)).map((f) => `/${f}`);
  expect(changed.length).toBeLessThan(Object.keys(old).length);
  expect(site.hits.filter((h) => h.startsWith('/assets/')).sort()).toEqual(changed.sort());
});

test('a first install that fails leaves no half-working copy, and finishes on a later visit', async ({ page, context, site, browserName }) => {
  site.intercept = (path, _req, res) => { if (!path.includes('ArcadeApp')) return false; res.statusCode = 503; res.end(); return true; };
  await start(page, site.url);
  await expect.poll(() => site.hits.some((h) => h.includes('ArcadeApp'))).toBe(true);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  await open(page, 'Files', 'files');
  site.intercept = () => false;
  await start(page, site.url);
  if (browserName === 'webkit') { await page.waitForTimeout(1000); await start(page, site.url); } // see above
  await controlled(page);
  await context.setOffline(true);
  await start(page, site.url);
  await open(page, 'Arcade', 'arcade');
});

for (const [name, intercept] of [
  ['answers 503', (_p: string, _q: unknown, res: { statusCode: number; end: (s: string) => void }) => { res.statusCode = 503; res.end('Service Unavailable'); return true; }],
  ['never answers', () => true],
] as const) {
  test(`a server that ${name} does not stop an installed copy from starting`, async ({ page, site }) => {
    await start(page, site.url);
    await controlled(page);
    site.intercept = intercept as Site['intercept'];
    for (const path of ['', 'index.html']) {
      const began = Date.now();
      await start(page, site.url + path);
      expect(Date.now() - began).toBeLessThan(4000);
    }
    await open(page, 'Text Editor', 'editor');
  });
}

test('a page and worker from different releases are never paired', async ({ page, context, site }) => {
  await start(page, site.url);
  await controlled(page);
  // Half a deployment: the new worker is up, but the page is still the old one.
  const old = readFileSync(new URL(`../../${V1}/index.html`, import.meta.url), 'utf8');
  site.dir = V2;
  site.intercept = (path, _req, res) => { if (path !== '/') return false; res.setHeader('Content-Type', 'text/html'); res.end(old); return true; };
  await update(page);
  await expect.poll(() => settled(page)).toBe(true);
  expect(await waiting(page)).toBe(false);
  await page.reload();
  await expect(dock(page)).toBeVisible();
  expect(await running(page)).toBe(release(V1).id);
  await open(page, 'Notes', 'notes');
  // The deployment finishes.
  site.intercept = () => false;
  await update(page);
  await expect.poll(() => waiting(page)).toBe(true);
  await page.close();
  const next = await context.newPage();
  await expect(async () => { await start(next, site.url); expect(await running(next)).toBe(release(V2).id); }).toPass({ timeout: 8000 });
});

test('"Restart now" switches one tab, but never underneath another', async ({ page, context, site }) => {
  await start(page, site.url);
  await controlled(page);
  const other = await context.newPage();
  await start(other, site.url);
  site.dir = V2;
  await page.bringToFront();
  await update(page);
  await page.getByRole('button', { name: 'Restart now' }).first().click();
  // WebKit may install an update twice, and asks to try again if clicked in between.
  await expect(async () => {
    const refused = page.getByText('Close your other NexoOS tabs first.').first();
    if (!(await refused.isVisible())) await page.getByRole('button', { name: 'Try again' }).first().click({ timeout: 500 }).catch(() => undefined);
    await expect(refused).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 8000 });
  expect([await running(page), await running(other)]).toEqual([release(V1).id, release(V1).id]);
  await other.close();
  // A closed tab can count as open for a moment longer, and then the offer simply comes back.
  await expect(async () => {
    if ((await running(page)) !== release(V2).id) await page.getByRole('button', { name: 'Try again' }).first().click({ timeout: 1000 });
    await expect.poll(() => running(page).catch(() => null), { timeout: 1500 }).toBe(release(V2).id);
  }).toPass({ timeout: 10_000 });
  await expect(dock(page)).toBeVisible();
  await open(page, 'Calculator', 'calculator');
});

test('Data Saver: nothing is downloaded for later, and Settings says why', async ({ page, site }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
  await start(page, site.url);
  await open(page, 'Settings', 'settings');
  await page.getByRole('button', { name: 'About' }).click();
  await expect(page.getByText('Off while your browser is saving data')).toBeVisible();
  expect(await page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, (await caches.keys()).length])).toEqual([0, 0]);
  expect(site.hits.some((h) => h.includes('ArcadeApp'))).toBe(false);
});
