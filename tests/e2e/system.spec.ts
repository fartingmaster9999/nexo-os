import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Desktop } from './helpers';

const APPS: [string, string][] = [['Files', 'files'], ['Browser', 'browser'], ['Terminal', 'terminal'], ['Text Editor', 'editor'], ['Notes', 'notes'], ['Calculator', 'calculator'], ['Arcade', 'arcade'], ['Nexo AI', 'nexo-ai'], ['Settings', 'settings']];

const audit = async (os: Desktop, what: string) => {
  // Let entry animations finish: axe reads half-faded text as low contrast.
  await os.page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page: os.page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.map((v) => `${what}: ${v.id} ${v.nodes.map((n) => n.target.join(' ') + ' ' + (n.any[0]?.message ?? '')).slice(0, 4).join(' | ')}`)).toEqual([]);
};

test('every app passes automated accessibility checks', async ({ os }) => {
  for (const [name, id] of APPS) {
    const w = await os.launch(name, id);
    await audit(os, name);
    await w.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(os.window(id)).toHaveCount(0);
  }
});

test('the shell passes automated accessibility checks', async ({ os, page }) => {
  await audit(os, 'desktop');
  await os.launch('Files', 'files');
  await page.keyboard.press('Control+Space');
  await audit(os, 'overview');
  await page.keyboard.press('Control+Shift+Space');
  await audit(os, 'apps');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Quick settings/ }).click();
  await audit(os, 'quick settings');
  await page.keyboard.press('Escape');
  await page.getByRole('banner', { name: 'Top panel' }).getByRole('button', { name: /\d:\d\d/ }).click();
  await audit(os, 'calendar');
});

test('settings apply at once and persist', async ({ os, page }) => {
  const w = await os.launch('Settings', 'settings');
  await w.getByRole('radio', { name: 'Violet' }).click();
  await w.getByRole('button', { name: 'Dock' }).click();
  await w.getByRole('radio', { name: 'Bottom' }).click();
  await w.getByRole('button', { name: 'Desktop', exact: true }).click();
  await w.getByRole('switch', { name: '24-hour clock' }).click();
  await w.getByRole('switch', { name: 'Show icons on the desktop' }).click();
  const check = async () => {
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#8b7bff');
    expect((await page.getByRole('navigation', { name: 'Dock' }).boundingBox())!.y).toBeGreaterThan(700);
    await expect(page.getByRole('group', { name: 'Desktop' }).getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('banner', { name: 'Top panel' })).not.toContainText(/[AP]M/);
  };
  await check();
  await page.reload();
  await os.ready();
  await check();
});

test('erasing really does start over', async ({ os, page }) => {
  await page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' }).click();
  await page.keyboard.press('Delete');
  const w = await os.launch('Settings', 'settings');
  await w.getByRole('radio', { name: 'Amber' }).click();
  await w.getByRole('button', { name: 'Storage' }).click();
  await w.getByRole('button', { name: 'Erase…' }).click();
  await Promise.all([page.waitForEvent('load'), w.getByRole('button', { name: 'Erase everything' }).click()]);
  await os.ready();
  await expect(page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' })).toBeVisible();
  await expect(os.dock('Trash')).toHaveAccessibleName('Trash, empty');
  await expect(page.locator('.window')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#2589ff');
});

test('the terminal and local pages cannot run code in the desktop', async ({ os, page }) => {
  const term = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(term)).toContain('$');
  await os.shell(term, `echo '<b id=ok>shown</b><script>parent.__pwned=1</script><img src=x onerror="parent.__pwned=1">' > evil.html; open evil.html`);
  await expect(os.window('browser').frameLocator('iframe').locator('#ok')).toHaveText('shown');
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
  os.errors.length = 0; // the sandbox logs each script it blocks, which is the point
});

test('reduced motion is respected', async ({ os, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
  const w = await os.launch('Files', 'files');
  expect(await w.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.001);
});

test('phone: windows fill the screen and touch opens things', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4273/');
  const toast = await page.locator('.animate-toast').boundingBox();
  expect(toast!.x).toBeGreaterThanOrEqual(0);
  expect(toast!.x + toast!.width).toBeLessThanOrEqual(390);
  await page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Home' }).tap();
  const w = page.locator('.window[data-app="files"]');
  await expect(w).toBeVisible();
  await expect.poll(() => w.boundingBox()).toEqual({ x: 0, y: 32, width: 390, height: 752 });
  await w.getByRole('option', { name: 'Documents' }).tap();
  await expect(w.getByRole('option', { name: 'Notes' })).toBeVisible();
  await page.getByRole('button', { name: 'Activities' }).tap();
  await expect(page.getByRole('button', { name: 'Switch to Documents' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await context.close();
});

test('shrinking the browser never strands a window', async ({ os, page }) => {
  const w = await os.launch('Browser', 'browser');
  const b = await os.settled(w);
  await os.drag({ x: b.x + b.width / 2 + 330, y: b.y + 5 }, { x: 1430, y: 700 });
  await page.setViewportSize({ width: 900, height: 560 });
  const small = await os.settled(w);
  expect(small.x).toBeLessThan(900 - 90);
  expect(small.y).toBeLessThan(560 - 40);
  expect(small.width).toBeLessThanOrEqual(900 - 56);
});
