import { expect, test as base, type Page } from '@playwright/test';
import { Desktop, isError } from './helpers';
import { serve } from './site.mjs';

const CDN = 'http://127.0.0.1:4274/';
const NEXT = 'http://127.0.0.1:4276/';
type Mode = 'up' | 'down' | 'tampered' | 'missing' | 'html' | 'disguised' | 'truncated' | 'other-release';
interface Setup { url: string; cdn: (mode: Mode) => Promise<void>; hits: () => Promise<number>; deploy: (dir: string) => void }

/** Every test has its own page origin, and the stand-in CDN keeps a separate switch for each. */
const test = base.extend<{ site: Setup }>({
  site: async ({}, use) => { // oxlint-disable-line no-empty-pattern
    const site = await serve('dist-e2e-cdn');
    const { port } = new URL(site.url);
    await use({
      url: site.url,
      cdn: async (mode) => expect(await (await fetch(`${CDN}__mode/${port}/${mode}`)).text()).toBe(mode),
      deploy: (dir) => { site.dir = dir; },
      hits: async () => Number(await (await fetch(`${CDN}__hits/${port}`)).text()),
    });
    await site.close();
  },
});
test.use({ serviceWorkers: 'allow' });

const booted = async (page: Page, site: Setup) => { await page.goto(site.url); await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible(); };
const scripts = (page: Page) => page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('/assets/')));
const open = async (page: Page, name: string, id: string) => {
  await page.getByRole('navigation', { name: 'Dock' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator(`.window[data-app="${id}"] .titlebar button`).first()).toBeVisible();
  await expect(page.locator(`.window[data-app="${id}"]`).getByRole('status', { name: /^Loading/ })).toHaveCount(0);
  await expect(page.getByText('could not be downloaded')).toHaveCount(0);
};
const cached = (page: Page) => page.evaluate(async () => {
  let n = 0;
  for (const key of await caches.keys()) n += (await (await caches.open(key)).keys()).length;
  return n;
});

test('loads code from the CDN and passes its own security policy', async ({ page, site }) => {
  await site.cdn('up');
  const problems: string[] = [];
  page.on('console', (m) => { if (isError(m)) problems.push(m.text()); });
  await booted(page, site);
  const urls = await scripts(page);
  expect(urls.filter((u) => u.endsWith('.js')).every((u) => u.startsWith(CDN))).toBe(true);
  await open(page, 'Files', 'files');
  await open(page, 'Terminal', 'terminal');
  // Only the loader's own check that this browser refuses a wrong hash. See cdn-loader.js.
  expect(problems.length).toBeGreaterThan(0);
  expect(problems.filter((p) => !p.includes('integrity-probe.js'))).toEqual([]);
});

test('falls back to its own server when the CDN is down', async ({ page, site }) => {
  await site.cdn('down');
  await booted(page, site);
  await open(page, 'Notes', 'notes');
  const code = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((u) => /assets\/.*\.js/.test(u)));
  // The whole core and the app. The CDN answered everything with an error, so none of it ran.
  expect(new Set(code.filter((u) => u.startsWith(site.url))).size).toBe(4);
});

test('refuses tampered CDN files and still starts safely', async ({ page, site }) => {
  await site.cdn('tampered');
  await booted(page, site);
  await open(page, 'Calculator', 'calculator');
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
});

for (const mode of ['missing', 'html', 'disguised', 'truncated', 'other-release'] as const) {
  test(`starts from its own server when the CDN's files are: ${mode}`, async ({ page, site }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await site.cdn(mode);
    await booted(page, site);
    await open(page, 'Notes', 'notes');
    expect(await site.hits()).toBeGreaterThan(0); // the CDN was asked, and refused
    const styles = await page.evaluate(() => [...document.styleSheets].map((s) => s.href).filter((h) => h?.includes('/assets/')));
    expect(styles).toEqual([expect.stringMatching(`^${site.url}assets/`)]);
    await open(page, 'Settings', 'settings');
    await page.getByRole('button', { name: 'About' }).click();
    await expect(page.getByText('This server')).toBeVisible();
    await expect(page.getByText('0.0.1')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

const release = (page: Page) => page.evaluate(() => document.querySelector('meta[name=nexo-release]')!.getAttribute('content')!);
const controlled = (page: Page) => expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), { timeout: 20_000 }).toBe('activated');
/** The releases that are saved on this device. */
const releases = (page: Page) => page.evaluate(async () => (await caches.keys()).map((key) => key.split(':').at(-1)!));
const terminal = async (page: Page, line: string) => {
  const os = new Desktop(page);
  const w = os.window('terminal');
  // After a restart its window is open again, but maybe behind another.
  if (!(await w.count()) || (await w.getAttribute('data-focused')) !== 'true') await os.launch('Terminal', 'terminal');
  await expect.poll(async () => (await os.screen(w)).trimEnd().endsWith('$')).toBe(true);
  await w.locator('.xterm-screen').click();
  await os.shell(w, line);
  return os.screen(w);
};

// The second and third are what happens when a site that is already in use changes how it is delivered.
for (const [name, from, to] of [
  ['one CDN release to the next', 'dist-e2e-cdn', 'dist-e2e-cdn-next'],
  ['the self-hosted build to the CDN build', 'dist-e2e', 'dist-e2e-cdn-next'],
  ['the CDN build back to the self-hosted build', 'dist-e2e-cdn', 'dist-e2e-next'],
] as const) {
  test(`updates from ${name}: never mixed, and files are kept`, async ({ page, context, site }) => {
    site.deploy(from);
    await booted(page, site);
    await controlled(page);
    const first = await release(page);
    await terminal(page, 'echo kept across updates > ~/kept.txt');
    site.deploy(to);
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())!.waiting)), { timeout: 15_000 }).toBe(true);
    // The open page stays on its own release, also for an app it had not loaded, and after a reload.
    await open(page, 'Calculator', 'calculator');
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible();
    expect(await release(page)).toBe(first);
    expect((await scripts(page)).filter((u) => u.startsWith(NEXT))).toEqual([]);

    await page.close();
    const next = await context.newPage();
    await context.setOffline(true);
    await expect(async () => { await booted(next, site); expect(await release(next)).not.toBe(first); }).toPass({ timeout: 8000 });
    const second = await release(next);
    expect(second.startsWith('0.0.2-')).toBe(true);
    expect((await scripts(next)).filter((u) => u.startsWith(CDN))).toEqual([]); // nothing from the old release's folder
    expect(await terminal(next, 'cat ~/kept.txt')).toContain('kept across updates');
    await open(next, 'Arcade', 'arcade');
    await expect.poll(() => releases(next)).toEqual([second]);
  });
}

test('without an offline copy, an open page stays on its own release after another is deployed', async ({ page, site }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } })); // so nothing is saved
  await booted(page, site);
  site.deploy('dist-e2e-cdn-next');
  await open(page, 'Notes', 'notes'); // the old release's folder on the CDN still has it
  await site.cdn('down');
  await page.getByRole('navigation', { name: 'Dock' }).getByRole('button', { name: /^Calculator/ }).click();
  // No server has the right file any more. The other release's file is not used in its place.
  await expect(page.getByText('Calculator could not be downloaded')).toBeVisible();
  expect((await scripts(page)).filter((u) => u.startsWith(NEXT))).toEqual([]);
  await booted(page, site);
  expect((await release(page)).startsWith('0.0.2-')).toBe(true);
});

test('once cached, works with the CDN gone and the network off', async ({ page, context, site }) => {
  await site.cdn('up');
  await booted(page, site);
  const release = (await (await fetch(`${site.url}release.json`)).json()) as { files: Record<string, unknown> };
  await expect.poll(() => cached(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(Object.keys(release.files).length + 2);
  await site.cdn('down');
  await open(page, 'Text Editor', 'editor'); // first load of this app happens after the CDN died
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible();
  await open(page, 'Arcade', 'arcade');
  await open(page, 'Terminal', 'terminal');
  expect(await site.hits()).toBe(0);
});
