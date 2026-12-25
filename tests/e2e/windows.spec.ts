import type { Page } from '@playwright/test';
import { expect, test } from './helpers';

test('move, resize, maximize, restore, minimize and close', async ({ os, page }) => {
  const w = await os.launch('Files', 'files');
  const start = await os.settled(w);
  await os.drag({ x: start.x + 330, y: start.y + 20 }, { x: start.x + 430, y: start.y + 80 });
  const moved = await os.settled(w);
  expect([moved.x - start.x, moved.y - start.y]).toEqual([100, 60]);

  await os.drag({ x: moved.x + moved.width, y: moved.y + moved.height }, { x: moved.x + moved.width - 120, y: moved.y + moved.height - 70 });
  const resized = await os.settled(w);
  expect([resized.width, resized.height]).toEqual([moved.width - 120, moved.height - 70]);
  await os.drag({ x: resized.x, y: resized.y + 200 }, { x: resized.x + resized.width - 60, y: resized.y + 200 });
  const squeezed = await os.settled(w);
  expect(squeezed.width).toBe(420); // the app's minimum
  expect(squeezed.x + squeezed.width).toBeCloseTo(resized.x + resized.width, 0);

  await page.mouse.dblclick(squeezed.x + 200, squeezed.y + 20);
  expect(await os.settled(w)).toEqual({ x: 56, y: 32, width: 1384, height: 868 });
  await page.mouse.click(400, 50, { button: 'right' });
  await expect(page.getByRole('menu', { name: 'Window menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await w.getByRole('button', { name: 'Restore' }).click();
  expect(await os.settled(w)).toEqual(squeezed);

  await w.getByRole('button', { name: 'Minimize' }).click();
  await expect(w).toBeHidden();
  await os.dock('Files').click();
  await expect(w).toBeVisible();
  expect(await os.settled(w)).toEqual(squeezed);
  await w.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(os.window('files')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Dock' }).getByRole('button', { name: /open/ })).toHaveCount(0);
});

test('snaps to halves, quarters and full screen by dragging, and tears off again', async ({ os }) => {
  const w = await os.launch('Terminal', 'terminal');
  const free = await os.settled(w);
  const bar = async () => { const b = await os.settled(w); return { x: b.x + b.width * 0.25, y: b.y + 20 }; };
  await os.drag(await bar(), { x: 0, y: 450 });
  expect(await os.settled(w)).toEqual({ x: 56, y: 32, width: 692, height: 868 });
  await os.drag(await bar(), { x: 1439, y: 890 });
  expect(await os.settled(w)).toEqual({ x: 748, y: 466, width: 692, height: 434 });
  await os.drag(await bar(), { x: 700, y: 33 });
  expect(await os.settled(w)).toEqual({ x: 56, y: 32, width: 1384, height: 868 });
  await os.drag(await bar(), { x: 600, y: 300 });
  const torn = await os.settled(w);
  expect([torn.width, torn.height]).toEqual([free.width, free.height]);
  expect(torn.x).toBeLessThan(600);
  expect(torn.x + torn.width).toBeGreaterThan(600);
});

test('focus, stacking and the keyboard switcher', async ({ os, page }) => {
  const files = await os.launch('Files', 'files');
  const calc = await os.launch('Calculator', 'calculator');
  const notes = await os.launch('Notes', 'notes');
  await page.keyboard.down('Alt');
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('dialog', { name: 'Switch windows' })).toBeVisible();
  await page.keyboard.press('Backquote');
  await page.keyboard.up('Alt');
  await expect(files).toHaveAttribute('data-focused', 'true');
  await page.keyboard.press('Alt+Shift+ArrowRight');
  expect((await os.settled(files)).x).toBe(748);
  await page.keyboard.press('Alt+q');
  await expect(os.window('files')).toHaveCount(0);
  await expect(notes).toHaveAttribute('data-focused', 'true');
  await os.dock('Calculator').click();
  await expect(calc).toHaveAttribute('data-focused', 'true');
  await page.keyboard.type('6*7=');
  await page.keyboard.press('Enter');
  await expect(calc.getByRole('status', { name: 'Display' })).toHaveText('42');
});

test('workspaces and the overview', async ({ os, page }) => {
  const files = await os.launch('Files', 'files');
  const term = await os.launch('Terminal', 'terminal');
  await page.getByRole('button', { name: 'Activities' }).click();
  const spaces = page.getByRole('group', { name: 'Workspaces' }).getByRole('button');
  await expect(spaces).toHaveCount(2);
  const card = page.getByRole('button', { name: /^Switch to Terminal/ });
  await os.settled(term);
  const from = (await card.boundingBox())!, to = (await spaces.nth(1).boundingBox())!;
  await os.drag({ x: from.x + 90, y: from.y + 90 }, { x: to.x + 30, y: to.y + 30 });
  await expect(spaces).toHaveCount(3);
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'Switch to Home' }).click();
  await expect(files).toBeVisible();
  await expect(term).toBeHidden();
  await page.keyboard.press('Control+Alt+ArrowRight');
  await expect(term).toBeVisible();
  await expect(files).toBeHidden();
  await page.keyboard.press('Control+Alt+Shift+ArrowLeft');
  await expect(files).toBeVisible();
  await expect(term).toHaveAttribute('data-focused', 'true');
});

test('launcher searches apps and files, entirely by keyboard', async ({ os, page }) => {
  await page.keyboard.press('Control+Space');
  await page.keyboard.type('welc');
  await expect(page.getByRole('option', { name: /Welcome.md/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(os.window('editor').getByRole('textbox')).toHaveValue(/Welcome to NexoOS/);
  await page.keyboard.press('Control+Space');
  await page.keyboard.type('zzzz');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Activities' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show apps' }).click();
  await page.getByRole('list', { name: 'All apps' }).getByRole('button', { name: 'System Monitor' }).click();
  await expect(os.window('monitor').getByRole('table')).toContainText('Text Editor');
});

/** Holds back every read of the filesystem until the returned function is called. */
async function holdFiles(page: Page) {
  const release = await page.evaluateHandle(() => new Promise<{ now: () => void }>((resolve) => {
    const open = indexedDB.open('nexo-os-fs');
    open.onsuccess = () => {
      // Other transactions wait for a readwrite one, and this one lives as long as it keeps asking.
      const store = open.result.transaction('nodes', 'readwrite').objectStore('nodes');
      let held = true;
      const ask = () => { store.count().onsuccess = () => { if (held) ask(); else open.result.close(); }; };
      ask();
      resolve({ now: () => { held = false; } });
    };
  }));
  return () => release.evaluate((r) => r.now());
}

test('Enter in the launcher only runs what matches the text typed so far', async ({ os, page }) => {
  const options = page.getByRole('option');
  await page.getByRole('button', { name: 'Activities' }).click();
  await page.keyboard.type('w');
  await expect(options.filter({ hasText: 'Welcome.md' })).toBeVisible();
  await expect(options.filter({ hasText: 'Downloads' })).toBeVisible();

  // What still matches stays in the list while the next search runs, and only that can be run.
  let release = await holdFiles(page);
  await page.keyboard.type('elc');
  await expect(options.filter({ hasText: 'Welcome.md' })).toBeVisible();
  await page.keyboard.press('Enter');
  await release();
  await expect(os.window('editor').getByRole('textbox')).toHaveValue(/Welcome to NexoOS/);
  await expect(os.window('files')).toHaveCount(0);

  // With nothing to run yet, Enter waits for the search, unless the text changes first.
  await page.getByRole('button', { name: 'Activities' }).click();
  release = await holdFiles(page);
  await page.keyboard.type('pict');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await expect(page.getByText('Nothing matches')).toHaveCount(0);
  await release();
  await expect(options).toHaveText([/Pictures/]);
  await expect(os.window('files')).toHaveCount(0);
  release = await holdFiles(page);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('downl');
  await page.keyboard.press('Enter');
  await expect(options).toHaveCount(0);
  await release();
  await expect(os.window('files')).toHaveAttribute('aria-label', 'Downloads');
});

test('windows and workspace come back after a reload', async ({ os, page }) => {
  const w = await os.launch('Files', 'files');
  await w.getByRole('option', { name: 'Documents' }).dblclick();
  await expect(w.getByRole('option', { name: 'Notes' })).toBeVisible();
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await os.launch('Calculator', 'calculator');
  await page.reload();
  await os.ready();
  await expect(w.getByRole('option', { name: 'Notes' })).toBeVisible();
  expect((await os.settled(w)).width).toBe(692);
  await expect(os.window('calculator')).toHaveAttribute('data-focused', 'true');
});

test('moving, resizing and maximizing leave the keyboard where it was', async ({ os }) => {
  await os.open();
  const w = await os.launch('Terminal', 'terminal');
  await expect(w.locator('.xterm-helper-textarea')).toBeFocused();
  let box = await os.settled(w);
  await os.drag({ x: box.x + 200, y: box.y + 20 }, { x: box.x + 260, y: box.y + 70 });
  await expect(w.locator('.xterm-helper-textarea')).toBeFocused();
  box = await os.settled(w);
  await os.drag({ x: box.x + box.width, y: box.y + box.height / 2 }, { x: box.x + box.width + 60, y: box.y + box.height / 2 });
  await expect(w.locator('.xterm-helper-textarea')).toBeFocused();
  await w.getByRole('button', { name: 'Maximize' }).click();
  await expect(w.locator('.xterm-helper-textarea')).toBeFocused();
});

for (const [name, app, minimized] of [['Terminal', 'terminal', false], ['Notes', 'notes', true]] as const) {
  test(`${name} takes the keyboard when first used after a reload${minimized ? ' that found it minimized' : ''}`, async ({ os, page }) => {
    const w = await os.launch(name, app);
    const text = w.locator('textarea');
    await expect(text).toBeFocused();
    if (minimized) await w.getByRole('button', { name: 'Minimize' }).click();
    await os.launch('Calculator', 'calculator');
    await page.evaluate(() => document.fonts.ready.then(() => undefined)); // Firefox reports a download cut short as an error
    await page.reload();
    await os.ready();
    await expect(text).toBeAttached();
    await os.dock(name).click();
    await expect(text).toBeFocused();
  });
}

for (const [name, app, chunk] of [['Notes', 'notes', 'NotesApp'], ['Text Editor', 'editor', 'EditorApp']] as const) {
  test(`${name} leaves the keyboard alone when it loads behind another window`, async ({ os, page }) => {
    const w = await os.launch(name, app);
    const text = w.locator('textarea');
    await expect(text).toBeFocused();
    const calc = await os.launch('Calculator', 'calculator');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    // Load it last, once Calculator already has the keyboard.
    let load = () => {};
    const turn = new Promise<void>((resolve) => { load = resolve; });
    await page.route((url) => url.pathname.includes(chunk), async (route) => { await turn; await route.continue(); });
    await page.reload();
    await os.ready();
    await page.keyboard.type('4');
    await expect(calc.getByRole('status', { name: 'Display' })).toHaveText('4');
    load();
    await expect(text).toBeVisible();
    await page.keyboard.type('2');
    await expect(calc.getByRole('status', { name: 'Display' })).toHaveText('42');
    await os.dock(name).click();
    await expect(text).toBeFocused();
  });
}

test('shortcuts work from the moment the desktop appears', async ({ os, page }) => {
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('nav[aria-label="Dock"]')) return;
      observer.disconnect();
      dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true }));
    }).observe(document, { childList: true, subtree: true });
  });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.reload();
  await os.ready();
  await expect(page.getByRole('dialog', { name: 'Activities' })).toBeVisible();
});
