import { expect, test as base, type Page } from '@playwright/test';
import { isError } from './helpers';
import { serve } from './site.mjs';

const CDN = 'http://127.0.0.1:4274/';
interface Setup { url: string; cdn: (mode: 'up' | 'down' | 'tampered') => Promise<void>; hits: () => Promise<number> }

/** Every test has its own page origin, and the stand-in CDN keeps a separate switch for each. */
const test = base.extend<{ site: Setup }>({
  site: async ({}, use) => { // oxlint-disable-line no-empty-pattern
    const site = await serve('dist-e2e-cdn');
    const { port } = new URL(site.url);
    await use({
      url: site.url,
      cdn: async (mode) => expect(await (await fetch(`${CDN}__mode/${port}/${mode}`)).text()).toBe(mode),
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
  const code = () => page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((u) => /assets\/.*\.js/.test(u)));
  // The core is three files, then the four parts and the app. The CDN answered everything with an error, so none of it ran.
  await expect.poll(async () => new Set((await code()).filter((u) => u.startsWith(site.url))).size).toBe(8);
});

test('refuses tampered CDN files and still starts safely', async ({ page, site }) => {
  await site.cdn('tampered');
  await booted(page, site);
  await open(page, 'Calculator', 'calculator');
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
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
