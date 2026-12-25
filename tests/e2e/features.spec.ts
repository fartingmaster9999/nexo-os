import type { Page } from '@playwright/test';
import { expect, holdFiles, test, type Desktop } from './helpers';

const search = async (page: Page, text: string) => { await page.keyboard.press('Control+Space'); await page.keyboard.type(text); };
const terminal = async (os: Desktop) => {
  const w = await os.launch('Terminal', 'terminal');
  await expect(w.locator('.xterm-helper-textarea')).toBeFocused();
  return w;
};
const box = (os: Desktop, app: string) => os.settled(os.window(app));
/** The work area of a 1440 by 900 desktop with the dock on the left. */
const AREA = { x: 56, y: 32, width: 1384, height: 868 };

test('search does sums, runs actions and looks inside files', async ({ os, page }) => {
  await search(page, '12*7');
  await expect(page.getByRole('option', { name: /^84/ })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('virtual machine');
  await expect(page.getByRole('option', { name: /Welcome\.md.*Line \d+/ })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('violet');
  await page.getByRole('option', { name: 'Accent color: Violet' }).click();
  const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
  await expect.poll(accent).toBe('#8b7bff');
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(accent).not.toBe('#8b7bff');
  await os.launch('Files', 'files');
  await search(page, 'maximize window');
  await page.keyboard.press('Enter');
  expect(await box(os, 'files')).toEqual(AREA);
});

test('two windows tile side by side and share the line between them', async ({ os, page }) => {
  await os.launch('Notes', 'notes');
  const files = await os.launch('Files', 'files');
  await files.getByRole('button', { name: 'Maximize' }).hover();
  const picker = page.getByRole('group', { name: 'Tile this window' });
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: 'Left half' }).click();
  await expect(picker).toHaveCount(0);
  await page.getByRole('group', { name: 'Choose a window for the other half' }).getByRole('button', { name: 'Notes' }).click();
  expect((await box(os, 'files')).width).toBe(692);
  expect((await box(os, 'notes')).x).toBe(748);

  await os.drag({ x: 748, y: 500 }, { x: 948, y: 500 });
  const [left, right] = [await box(os, 'files'), await box(os, 'notes')];
  expect(left).toEqual({ ...AREA, width: 892 });
  expect(right).toEqual({ ...AREA, x: 948, width: 492 });
  await os.reload();
  expect(await box(os, 'notes')).toEqual(right); // the line is part of the session

  await page.keyboard.press('Control+Alt+d');
  await expect(os.window('files')).toBeHidden();
  await page.keyboard.press('Control+Alt+d');
  await expect(os.window('files')).toBeVisible();
});

test('moving to the trash can be undone from its message or the keyboard', async ({ os, page }) => {
  const icon = page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' });
  await icon.click();
  await page.keyboard.press('Delete');
  await expect(icon).toHaveCount(0);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(icon).toBeVisible();
  const w = await os.launch('Files', 'files');
  await w.getByRole('option', { name: 'Desktop' }).dblclick();
  const file = w.getByRole('option', { name: /Welcome\.md/ });
  await file.click();
  await page.keyboard.press('Delete');
  await expect(file).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(file).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(file).toHaveCount(0);
});

test('Quick Look opens with Space and moves with the arrows', async ({ os, page }) => {
  const term = await terminal(os);
  await os.shell(term, 'cd Documents && echo first > a.txt && echo second > b.txt');
  const w = await os.launch('Files', 'files');
  await w.getByRole('option', { name: 'Documents' }).dblclick();
  await w.getByRole('option', { name: /a\.txt/ }).click();
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog', { name: 'Quick Look: a.txt' })).toContainText('first');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Quick Look: b.txt' })).toContainText('second');
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an earlier version of a file can be read and brought back', async ({ os, page }) => {
  const term = await terminal(os);
  await os.shell(term, 'echo "the first text" > a.txt && echo short > a.txt && open a.txt');
  const w = os.window('editor');
  const text = w.getByRole('textbox', { name: 'Contents of a.txt' });
  await expect(text).toHaveValue('short\n');
  await w.getByRole('button', { name: 'Editor menu' }).click();
  await page.getByRole('menuitem', { name: /Version history/ }).click();
  const dialog = page.getByRole('dialog', { name: /Version history/ });
  await expect(dialog).toContainText('the first text');
  await dialog.getByRole('button', { name: 'Restore this version' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(text).toHaveValue('the first text\n');
});

test('Nexo AI shows its steps, waits, does them, and undoes them', async ({ os, page }) => {
  const w = await os.launch('Nexo AI', 'nexo-ai');
  const field = w.getByLabel('Ask Nexo AI');
  await field.fill('make a folder called Ideas on the desktop and turn on night light');
  await page.keyboard.press('Enter');
  await expect(w.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveText([/Create the folder “Ideas”/, /Turn on night light/]);
  const folder = page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Ideas' });
  await expect(folder).toHaveCount(0);
  await w.getByRole('button', { name: 'Run 2 steps' }).click();
  await expect(folder).toBeVisible();
  await w.getByRole('radio', { name: 'Activity' }).click();
  await expect(w).toContainText('Turn on night light');
  await w.getByRole('radio', { name: 'Ask' }).click();
  for (const _ of [1, 2]) {
    await field.fill('undo');
    await page.keyboard.press('Enter');
    await w.getByRole('button', { name: 'Do it' }).click();
    await expect(w.getByRole('button', { name: 'Do it' })).toHaveCount(0);
  }
  await expect(folder).toHaveCount(0);

  // Emptying the trash asks again, whatever was agreed to here.
  await field.fill('empty the trash');
  await page.keyboard.press('Enter');
  await w.getByRole('button', { name: 'Do it' }).click();
  await page.getByRole('dialog', { name: 'Empty the trash?' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(w).toContainText('You decided against it.');
});

test('a routine saved from the desktop opens the same windows again', async ({ os, page }) => {
  await os.launch('Files', 'files');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await search(page, 'save this desktop');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Save this desktop' }).getByLabel('Name').fill('Morning');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Saved “Morning”' })).toBeVisible();
  await page.keyboard.press('Alt+q');
  await expect(os.window('files')).toHaveCount(0);
  await search(page, 'morning');
  await page.keyboard.press('Enter');
  expect((await box(os, 'files')).width).toBe(692);
});

test('a timer runs on without its window, survives a reload, and says when it is over', async ({ os, page }) => {
  await search(page, 'clock');
  await page.keyboard.press('Enter');
  const w = os.window('clock');
  await w.getByLabel('Minutes').last().fill('0.1');
  await w.getByLabel('What for').fill('Tea');
  await w.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(w.getByRole('timer', { name: /^Tea/ })).toBeVisible();
  await page.keyboard.press('Alt+q');
  await os.reload();
  await expect(page.getByRole('banner').getByText(/^0:0\d$/)).toBeVisible();
  await expect(page.getByText('Tea', { exact: true })).toBeVisible({ timeout: 9000 });
  await expect(page.getByRole('banner').getByText(/^0:0\d$/)).toHaveCount(0);
});

test('the stopwatch counts laps', async ({ os, page }) => {
  await search(page, 'stopwatch');
  await page.keyboard.press('Enter');
  const w = os.window('clock');
  await w.getByRole('radio', { name: 'Stopwatch' }).click();
  await w.getByRole('button', { name: 'Start' }).click();
  await w.getByRole('button', { name: 'Lap' }).click();
  await w.getByRole('button', { name: 'Pause' }).click();
  await expect(w.getByRole('row')).toHaveCount(2);
  await w.getByRole('button', { name: 'Reset' }).click();
  await expect(w.getByRole('timer', { name: 'Stopwatch' })).toHaveText('0:00.00');
});

test('a sketch is drawn, undone, saved, and shown as a thumbnail', async ({ os, page }) => {
  await search(page, 'sketch');
  await page.keyboard.press('Enter');
  const w = os.window('sketch');
  const paper = w.getByRole('application');
  await os.settled(w);
  const at = (await paper.boundingBox())!;
  await os.drag({ x: at.x + 60, y: at.y + 60 }, { x: at.x + 200, y: at.y + 160 });
  await os.drag({ x: at.x + 60, y: at.y + 160 }, { x: at.x + 200, y: at.y + 60 });
  await expect(paper).toHaveAccessibleName(/2 strokes/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paper).toHaveAccessibleName(/1 strokes?/);
  await w.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').getByRole('button', { name: 'Show' }).click();
  await expect(os.window('viewer').getByRole('img')).toBeVisible();
  const files = await os.launch('Files', 'files');
  await files.getByRole('option', { name: 'Pictures' }).dblclick();
  await expect(files.getByRole('option', { name: /^Sketch .*\.png/ }).locator('img')).toHaveAttribute('src', /^blob:/);
});

test('the editor finds and replaces, and undo takes the replacement back', async ({ os, page }) => {
  const w = await os.launch('Text Editor', 'editor');
  const text = w.getByRole('textbox', { name: /^Contents/ });
  await text.fill('one two one\nONE');
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('one');
  await expect(w).toContainText('1 of 3');
  await w.getByRole('button', { name: 'Match case' }).click();
  await expect(w).toContainText('1 of 2');
  await w.getByLabel('Replace with').fill('1');
  await w.getByRole('button', { name: 'All' }).click();
  await expect(text).toHaveValue('1 two 1\nONE');
  await page.keyboard.press('Escape');
  await expect(text).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text).toHaveValue('one two one\nONE');
});

test('Tab, Enter and comments help with code, and colors sit exactly on the text', async ({ os, page }) => {
  const term = await terminal(os);
  await os.shell(term, 'touch a.ts && open a.ts');
  const w = os.window('editor');
  const text = w.getByRole('textbox', { name: 'Contents of a.ts' });
  await expect(text).toBeFocused();
  await expect(text).toBeEditable();
  await page.keyboard.type('if (x) {');
  await page.keyboard.press('Enter');
  await page.keyboard.type('return 1;');
  await expect(text).toHaveValue('if (x) {\n  return 1;');
  await page.keyboard.press('ControlOrMeta+/');
  await expect(text).toHaveValue('if (x) {\n  // return 1;');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Tab');
  await expect(text).toHaveValue('  if (x) {\n    // return 1;');
  // The colored copy lies under the field, so a difference in size would show as doubled text.
  const sizes = await w.locator('.editor-sheet').evaluate((el) => [...el.children].map((c) => [c.getBoundingClientRect().x, c.getBoundingClientRect().width, getComputedStyle(c).lineHeight, getComputedStyle(c).paddingLeft].join()));
  expect(new Set(sizes).size).toBe(1);
});

test('a file that is still opening cannot be typed into or saved over', async ({ os, page }) => {
  await page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' }).dblclick();
  const w = os.window('editor');
  const text = w.getByRole('textbox', { name: 'Contents of Welcome.md' });
  await expect(text).toHaveValue(/Welcome to NexoOS/);
  let start = () => {};
  const turn = new Promise<void>((resolve) => { start = resolve; });
  await page.route((url) => url.pathname.includes('EditorApp'), async (route) => { await turn; await route.continue(); });
  await os.reload();
  const release = await holdFiles(page);
  start();
  await expect(text).toBeFocused();
  await page.keyboard.type('x');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(text).toHaveValue('');
  await release();
  await expect(text).toHaveValue(/^# Welcome to NexoOS/);
  await expect(text).toBeEditable();
});

test('the guide notices what has been tried', async ({ os, page }) => {
  await page.getByRole('button', { name: 'Show me around' }).click();
  const w = os.window('guide');
  await w.getByRole('radio', { name: 'Aurora' }).click();
  await w.getByRole('button', { name: 'Next' }).click();
  const done = w.getByRole('img', { name: 'Done' });
  await expect(done).toHaveCount(0);
  await search(page, 'files');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(done).toHaveCount(2);
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByRole('switch', { name: 'Keep earlier versions' }).click();
  await w.getByRole('button', { name: 'Finish' }).click();
  await expect(w).toHaveCount(0);
});

test('holding Enter in search cannot empty the trash', async ({ os, page }) => {
  await page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' }).click();
  await page.keyboard.press('Delete');
  await expect(os.dock('Trash')).toHaveAccessibleName(/1 item|full/);
  await search(page, 'empty the trash');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.down('Enter'); // every one after the first is a repeat
    await page.waitForTimeout(30);
  }
  await page.keyboard.up('Enter');
  const question = page.getByRole('dialog', { name: 'Empty the trash?' });
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(os.dock('Trash')).toHaveAccessibleName(/1 item|full/);
  await question.getByRole('button', { name: 'Empty the trash' }).click();
  await expect(os.dock('Trash')).toHaveAccessibleName(/empty/);
});

test('a timer goes off once, whichever tab it was set in, and both know of it', async ({ os, page, context }) => {
  const other = await context.newPage();
  await other.goto('./');
  await expect(other.getByRole('navigation', { name: 'Dock' })).toBeVisible();
  await page.bringToFront();
  const w = await terminal(os);
  await os.shell(w, 'nexo timer.start minutes=0.05 label=Tea');
  const toast = (tab: typeof page) => tab.getByText('Tea', { exact: true });
  await expect(async () => expect(await toast(page).count() + await toast(other).count()).toBe(1)).toPass({ timeout: 8000 });
  await page.waitForTimeout(2500);
  expect(await toast(page).count() + await toast(other).count()).toBe(1);
  for (const tab of [page, other]) {
    expect(await tab.evaluate(() => (JSON.parse(localStorage.getItem('nexo.notifications') ?? '[]') as { title: string }[]).filter((n) => n.title === 'Tea').length)).toBe(1);
    await expect(tab.getByRole('img', { name: 'Unread notifications' })).toBeVisible();
  }
});

test('the terminal keeps its history and can control the desktop', async ({ os, page }) => {
  const w = await terminal(os);
  await os.shell(w, 'echo remember me');
  await os.shell(w, 'nexo window.tile zone=right');
  expect((await box(os, 'terminal')).x).toBe(748);
  await os.shell(w, 'nexo trash.everything');
  expect(await os.screen(w)).toContain('no action called trash.everything');
  await os.reload();
  await expect.poll(() => os.screen(w)).toContain('$');
  await w.click();
  await page.keyboard.press('Control+r');
  await page.keyboard.type('reme');
  await expect.poll(() => os.screen(w)).toContain('echo remember me');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await os.screen(w)).split('remember me').length).toBeGreaterThanOrEqual(3);
});
