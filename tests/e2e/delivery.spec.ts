import { expect, test as base, type Page } from '@playwright/test';

const ORIGIN = 'http://127.0.0.1:4275/';
const CDN = 'http://127.0.0.1:4274/';
const test = base.extend({});
// One shared stand-in CDN, so these run in order.
test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'allow' });

const cdn = async (mode: 'up' | 'down' | 'tampered') => expect(await (await fetch(`${CDN}__mode/${mode}`)).text()).toBe(mode);
const booted = async (page: Page) => { await page.goto(ORIGIN); await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible(); };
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
test.afterAll(() => cdn('up'));

test('loads code from the CDN and passes its own security policy', async ({ page }) => {
  await cdn('up');
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await booted(page);
  const urls = await scripts(page);
  expect(urls.filter((u) => u.endsWith('.js')).every((u) => u.startsWith(CDN))).toBe(true);
  await open(page, 'Files', 'files');
  await open(page, 'Terminal', 'terminal');
  expect(problems).toEqual([]);
});

test('falls back to its own server when the CDN is down', async ({ page }) => {
  await cdn('down');
  await booted(page);
  await open(page, 'Notes', 'notes');
  expect(await page.evaluate(() => [...document.scripts].at(-1)!.src)).toContain(ORIGIN);
});

test('refuses tampered CDN files and still starts safely', async ({ page }) => {
  await cdn('tampered');
  await booted(page);
  await open(page, 'Calculator', 'calculator');
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
});

test('once cached, works with the CDN gone and the network off', async ({ page, context }) => {
  await cdn('up');
  await booted(page);
  const release = (await (await fetch(`${ORIGIN}release.json`)).json()) as { files: Record<string, unknown> };
  await expect.poll(() => cached(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(Object.keys(release.files).length + 2);
  await cdn('down');
  await open(page, 'Text Editor', 'editor'); // first load of this app happens after the CDN died
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible();
  await open(page, 'Arcade', 'arcade');
  await open(page, 'Terminal', 'terminal');
  expect(await (await fetch(`${CDN}__hits`)).text()).toBe('0');
});
