import type { Page, Route } from '@playwright/test';
import { Desktop, expect, test as base } from './helpers';

/** The desktop starts without some of its code. These hold that code back, or lose it, on purpose. */
const test = base.extend<{ slow: { release: () => Promise<void>; lose: () => Promise<void>; lost: Set<string> } }>({
  slow: async ({ page }, use) => {
    const held: Route[] = [];
    const lost = new Set<string>();
    let mode: 'hold' | 'lose' | 'pass' = 'hold';
    await page.route(/assets\/(actions|look|popups|backup)-/, async (route) => {
      if (mode === 'hold') held.push(route);
      else if (mode === 'lose') { lost.add(route.request().url()); await route.abort(); }
      else await route.continue();
    });
    await use({
      release: async () => { mode = 'pass'; for (const r of held.splice(0)) await r.continue().catch(() => undefined); },
      lose: async () => { mode = 'lose'; for (const r of held.splice(0)) { lost.add(r.request().url()); await r.abort().catch(() => undefined); } },
      lost,
    });
  },
});
test.use({ serviceWorkers: 'block' });

const start = async (page: Page) => {
  const os = new Desktop(page);
  await page.goto('./');
  await os.ready();
  return os;
};

test('typing right after the desktop appears loses nothing, and Enter waits for the right result', async ({ page, slow }) => {
  const os = await start(page);
  const w = await os.launch('Files', 'files');
  await page.keyboard.press('Control+Space');
  await page.keyboard.type('tile the window to the left');
  await expect(page.getByRole('combobox', { name: 'Search' })).toHaveValue('tile the window to the left');
  await page.keyboard.press('Enter');
  await slow.release();
  await expect(page.getByRole('dialog', { name: 'Activities' })).toHaveCount(0);
  await expect.poll(async () => (await os.settled(w)).width).toBeLessThan(760);
});

test('without those parts the desktop still works, says what is missing, and recovers', async ({ page, slow }) => {
  const os = await start(page);
  await slow.lose();
  // Each is tried once while the desktop is idle.
  await expect.poll(() => slow.lost.size, { timeout: 12_000 }).toBe(4);
  // Panel menus
  await page.getByRole('button', { name: /^Quick settings/ }).click();
  const panel = page.getByRole('dialog', { name: 'Quick settings' });
  await expect(panel).toContainText('This could not be downloaded');
  await slow.release();
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.getByRole('button', { name: /^Night light/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await slow.lose();
  // Search finds everything but actions.
  await page.keyboard.press('Control+Space');
  await page.keyboard.type('welcome');
  await expect(page.getByRole('option', { name: /Welcome\.md/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // Quick Look
  await page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' }).click();
  await page.keyboard.press('Space');
  await expect(page.getByText('This file could not be shown')).toBeVisible();
  // Files does not need any of them.
  await os.launch('Files', 'files');
  // Terminal does.
  await os.dock('Terminal').click();
  const terminal = os.window('terminal');
  await expect(terminal).toContainText('Terminal could not be downloaded');
  await slow.release();
  await terminal.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => os.screen(terminal)).toContain('$');
});
