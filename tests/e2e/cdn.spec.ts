import type { BrowserContext, Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { isError } from './helpers';

/** Starting from the CDN, with each test controlling exactly when and how the CDN answers. */
const ORIGIN = 'http://127.0.0.1:4275/';
const CDN = 'http://127.0.0.1:4274/';
const PROBE = /Failed to find a valid digest.*integrity-probe|integrity.*integrity-probe|integrity-probe.*integrity/i;

const dock = (page: Page) => page.getByRole('navigation', { name: 'Dock' });
const appWindow = (page: Page, id: string) => page.locator(`.window[data-app="${id}"]`);
const open = async (page: Page, name: string) => dock(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const styles = (page: Page) => page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => (l as HTMLLinkElement).href));
const isCore = (url: string) => /\/(index|shared|rolldown-runtime)-/.test(url);

/** Counts every evaluation of a NexoOS module graph, wherever it was loaded from. */
async function countBoots(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __roots: number; __starts: number };
    w.__roots = 0;
    w.__starts = 0;
    let booted = false;
    Object.defineProperty(window, '__nexoBooted', { get: () => { w.__starts++; return booted; }, set: (v) => { booted = v; w.__roots++; } });
  });
  return () => page.evaluate(() => { const w = window as unknown as { __roots: number; __starts: number }; return { roots: w.__roots, starts: w.__starts }; });
}
const collect = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (isError(m)) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
/** Hold matching CDN requests until released. */
async function hold(target: Page | BrowserContext, match: (url: string) => boolean) {
  const held: Route[] = [];
  await target.route((url) => url.href.startsWith(CDN) && match(url.href), (route) => void held.push(route));
  return { held, release: async () => { for (const route of held.splice(0)) await route.continue().catch(() => undefined); } };
}

test('runs from the CDN with every file verified, and is silent from the second visit', async ({ page }) => {
  const errors = collect(page);
  const boots = await countBoots(page);
  await page.goto(ORIGIN);
  await expect(dock(page)).toBeVisible();
  expect(await styles(page)).toEqual([expect.stringMatching(`^${CDN}assets/style-`)]);
  for (const [name, id] of [['Files', 'files'], ['Terminal', 'terminal']] as const) {
    await open(page, name);
    await expect(appWindow(page, id).locator('.titlebar button').first()).toBeVisible();
  }
  // The terminal's own styles arrived with the core stylesheet, not as an unverified extra.
  expect(await styles(page)).toHaveLength(1);
  expect(await page.locator('.xterm-screen').evaluate((el) => getComputedStyle(el).position)).toBe('relative');
  expect(await boots()).toEqual({ roots: 1, starts: 1 });
  const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
  expect(loaded.filter((u) => /\.(js|css)$/.test(u) && u.includes('/assets/')).every((u) => u.startsWith(CDN))).toBe(true);
  // Fonts cannot carry a hash in CSS, so they come from the page's own server.
  const fonts = loaded.filter((u) => u.endsWith('.woff2'));
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.every((u) => u.startsWith(ORIGIN))).toBe(true);
  // Checking that the browser enforces hashes means having it refuse one, once.
  expect(errors.filter((e) => !PROBE.test(e))).toEqual([]);
  errors.length = 0;
  await page.reload();
  await expect(dock(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('styles arrive but code does not: gives up after 8 seconds, and late code never runs', async ({ page }) => {
  await page.clock.install();
  const boots = await countBoots(page);
  const slow = await hold(page, (url) => isCore(url));
  await page.goto(ORIGIN, { waitUntil: 'commit' });
  await expect.poll(() => slow.held.length).toBe(3);
  await expect.poll(() => styles(page)).toHaveLength(1);
  await page.clock.runFor(6500); // real time counts too
  await expect(dock(page)).toHaveCount(0);
  await page.clock.runFor(1600);
  await expect(dock(page)).toBeVisible();
  expect(await styles(page)).toEqual([expect.stringMatching(`^${ORIGIN}assets/style-`)]);
  // Now the CDN answers after all, with perfectly good files.
  // WebKit cancels a download once its link is removed, so there the answer goes nowhere at all.
  const late = page.waitForResponse((r) => r.url().startsWith(CDN) && r.url().includes('/shared-'), { timeout: 2000 }).catch(() => null);
  await slow.release();
  await late;
  await open(page, 'Notes');
  await expect(appWindow(page, 'notes').getByRole('button', { name: 'New note' })).toBeVisible();
  expect(await boots()).toEqual({ roots: 1, starts: 1 });
  expect(await styles(page)).toHaveLength(1);
});

test('a reply that arrives while the fallback is loading does not start a second copy', async ({ page }) => {
  await page.clock.install();
  const boots = await countBoots(page);
  const slow = await hold(page, (url) => /\/shared-/.test(url));
  const own: Route[] = [];
  await page.route((url) => url.href.startsWith(ORIGIN) && isCore(url.href), (route) => void own.push(route));
  await page.goto(ORIGIN, { waitUntil: 'commit' });
  await expect.poll(() => slow.held.length).toBe(1);
  await page.clock.runFor(8100);
  await expect.poll(() => own.length).toBe(3); // the fallback has begun, and is waiting
  await slow.release(); // the CDN's copy is now complete
  await page.waitForTimeout(300);
  expect(await boots()).toEqual({ roots: 0, starts: 0 });
  for (const route of own) await route.continue();
  await expect(dock(page)).toBeVisible();
  expect(await boots()).toEqual({ roots: 1, starts: 1 });
  expect(await styles(page)).toEqual([expect.stringMatching(`^${ORIGIN}assets/style-`)]);
});

for (const [what, match] of [['the whole CDN is', () => true], ['its last module is', (url: string) => url.includes('/shared-')], ['its entry is', (url: string) => url.includes('/index-')], ['its stylesheet is', (url: string) => url.endsWith('.css')]] as const) {
  test(`starts from its own server when ${what} blocked by the network`, async ({ page }) => {
    const boots = await countBoots(page);
    await page.route((url) => url.href.startsWith(CDN) && match(url.href), (route) => route.abort());
    await page.goto(ORIGIN);
    await expect(dock(page)).toBeVisible();
    await open(page, 'Notes');
    await expect(appWindow(page, 'notes').getByRole('button', { name: 'New note' })).toBeVisible();
    expect(await boots()).toEqual({ roots: 1, starts: 1 });
    expect(await styles(page)).toEqual([expect.stringMatching(`^${ORIGIN}assets/style-`)]);
  });
}

for (const [how, fault] of [['fails', 'abort'], ['serves altered code', 'tamper'], ['hangs', 'hang']] as const) {
  test(`after starting, a CDN that ${how} does not stop an app from opening`, async ({ page }) => {
    if (fault === 'hang') await page.clock.install();
    const boots = await countBoots(page);
    const idle = page.waitForResponse(/\/popups-/, { timeout: 15_000 });
    await page.goto(ORIGIN);
    await expect(dock(page)).toBeVisible();
    // The last of what is fetched while the desktop is idle, so that only the app is left to ask for.
    await (await idle).finished();
    let asked = 0;
    await page.route((url) => url.href.startsWith(CDN), (route) => {
      asked++;
      if (fault === 'abort') return route.abort();
      if (fault === 'tamper') return route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: 'window.__pwned = 1; export default () => null' });
    });
    await open(page, 'Settings');
    if (fault === 'hang') { await expect.poll(() => asked).toBe(1); await page.clock.runFor(8100); }
    const w = appWindow(page, 'settings');
    // The app must share the running desktop's state, not bring a second copy of it.
    await w.getByRole('radio', { name: 'Violet' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).not.toBe('#2589ff');
    const before = asked;
    await open(page, 'Calculator');
    await expect(appWindow(page, 'calculator').locator('.titlebar')).toBeVisible();
    await expect(page.getByText('could not be downloaded')).toHaveCount(0);
    expect([before, asked]).toEqual([expect.any(Number), before]); // one failure is enough to stop asking
    expect(before).toBeGreaterThan(0);
    expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
    expect(await boots()).toEqual({ roots: 1, starts: 1 });
    const core = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\/(index|shared)-.*\.js/.test(n)));
    expect(core.filter((u) => u.startsWith(ORIGIN))).toEqual([]);
  });
}

test('parts of the desktop come from its own server if the CDN fails after starting', async ({ page }) => {
  const boots = await countBoots(page);
  await page.route((url) => url.href.startsWith(CDN) && /\/(actions|look|popups|backup)-/.test(url.pathname), (route) => route.abort());
  await page.goto(ORIGIN);
  await expect(dock(page)).toBeVisible();
  await page.getByRole('button', { name: /^Quick settings/ }).click();
  const night = page.getByRole('dialog', { name: 'Quick settings' }).getByRole('button', { name: /^Night light/ });
  await night.click();
  // They act on the desktop that is running, and are not a second copy of it.
  await expect(night).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.mix-blend-multiply')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Space');
  await page.keyboard.type('turn off night light');
  await page.keyboard.press('Enter');
  await expect(page.locator('.mix-blend-multiply')).toHaveCount(0);
  expect(await boots()).toEqual({ roots: 1, starts: 1 });
});

test('CDN and own server both failing is reported, even without the status line', async ({ page }) => {
  const errors = collect(page);
  await page.route((url) => url.pathname.includes('/assets/'), (route) => route.abort());
  await page.goto(ORIGIN);
  await expect(page.locator('#boot-status')).toContainText('could not be downloaded');

  // Again, but with the boot screen removed while the files are still loading.
  await page.unrouteAll();
  const waiting: Route[] = [];
  await page.route((url) => url.pathname.includes('/assets/'), (route) => void waiting.push(route));
  await page.reload({ waitUntil: 'commit' });
  await expect.poll(() => waiting.length).toBeGreaterThan(0);
  await page.evaluate(() => document.getElementById('boot')?.remove());
  await expect.poll(async () => { for (const r of waiting.splice(0)) await r.abort().catch(() => undefined); return page.locator('#boot-status').count(); }).toBe(1);
  await expect(page.locator('#boot-status')).toContainText('could not be downloaded');
  expect(errors.filter((e) => /TypeError|of null|is null|null is not/.test(e))).toEqual([]);
});

test('an app that no server can supply says so, and the desktop carries on', async ({ page }) => {
  await page.goto(ORIGIN);
  await expect(dock(page)).toBeVisible();
  await page.route((url) => url.pathname.includes('NotesApp'), (route) => route.abort());
  await open(page, 'Notes');
  await expect(appWindow(page, 'notes').getByText('Notes could not be downloaded')).toBeVisible();
  await open(page, 'Calculator');
  await expect(appWindow(page, 'calculator').locator('.titlebar')).toBeVisible();
});

test('a browser that does not check module hashes never runs code from the CDN', async ({ page }) => {
  // Take the hashes away from the import map, which is how an older browser sees it.
  await page.route(ORIGIN, async (route) => {
    const response = await route.fetch();
    // The loader still needs the hashes for its own links, so hand them back to it alone.
    const patch = '<script>const p = JSON.parse; JSON.parse = (t) => { const m = p(t); if (m && m.ignored) m.integrity = m.ignored; return m; };</script>';
    const body = (await response.text()).replace('"integrity":{', '"ignored":{').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, patch);
    const headers = response.headers();
    delete headers['content-security-policy'];
    await route.fulfill({ response, headers, body });
  });
  const boots = await countBoots(page);
  await page.goto(ORIGIN);
  await expect(dock(page)).toBeVisible();
  expect(await boots()).toEqual({ roots: 1, starts: 1 });
  expect(await styles(page)).toEqual([expect.stringMatching(`^${ORIGIN}assets/style-`)]);
  expect(await page.evaluate(() => localStorage.getItem('nexo.integrity'))).toBeNull();
});
