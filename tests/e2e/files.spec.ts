import { expect, test } from './helpers';

test('create, rename, copy, trash and restore in Files', async ({ os, page }) => {
  const w = await os.launch('Files', 'files');
  const item = (name: string) => w.getByRole('option', { name, exact: true });
  const menu = async (label: string) => page.getByRole('menuitem', { name: label }).click();
  const list = w.getByRole('listbox', { name: /^Contents/ });
  const answer = async (text: string) => { await expect(w.getByRole('dialog').getByRole('textbox')).toBeFocused(); await page.keyboard.type(text); await page.keyboard.press('Enter'); };

  await w.getByRole('button', { name: 'Folder actions' }).click();
  await menu('New folder…');
  await answer('Projects');
  await expect(item('Projects')).toBeVisible();

  await w.getByRole('button', { name: 'Folder actions' }).click();
  await menu('New folder…');
  await answer('Projects');
  await expect(w.getByRole('alert')).toContainText('already exists');
  await page.keyboard.press('Escape');

  await item('Projects').click({ button: 'right' });
  await menu('Rename…');
  await answer('Work');
  await expect(item('Work')).toBeVisible();

  await item('Work').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(item('Work (2)')).toBeVisible();
  await item('Work (2)').click();
  await page.keyboard.press('Delete');
  await expect(item('Work (2)')).toHaveCount(0);

  await w.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Trash' }).click();
  await item('Work (2)').click();
  await w.getByRole('button', { name: 'Restore', exact: true }).first().click();
  await expect(w.getByText('Trash is empty')).toBeVisible();
  await w.getByRole('button', { name: 'Back' }).click();
  await expect(item('Work (2)')).toBeVisible();
  await expect(list).toBeVisible();
});

test('drag files between folders, the desktop and the trash', async ({ os, page, browserName }) => {
  test.skip(browserName === 'webkit' && process.platform === 'win32', 'WebKit on Windows drops custom drag data, on any page');
  const w = await os.launch('Files', 'files');
  await w.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Desktop' }).click();
  await w.getByRole('option', { name: 'Welcome.md' }).dragTo(w.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Documents' }));
  await expect(w.getByText('This folder is empty')).toBeVisible();
  const desktop = page.getByRole('group', { name: 'Desktop' });
  await expect(desktop.getByRole('button', { name: 'Welcome.md' })).toHaveCount(0);
  await w.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Documents' }).click();
  await w.getByRole('option', { name: 'Welcome.md' }).dragTo(desktop, { targetPosition: { x: 200, y: 850 } });
  await expect(desktop.getByRole('button', { name: 'Welcome.md' })).toBeVisible();
  await desktop.getByRole('button', { name: 'Welcome.md' }).dragTo(os.dock('Trash'));
  await expect(os.dock('Trash')).toHaveAccessibleName('Trash, 1 items');
});

test('imports files from the computer and shows pictures', async ({ os, page }) => {
  const w = await os.launch('Files', 'files');
  await w.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Pictures' }).click();
  await w.locator('input[type=file]').setInputFiles({ name: 'dot.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><script>parent.__pwned=1</script><rect width="40" height="30" fill="red"/></svg>') });
  await w.getByRole('option', { name: 'dot.svg' }).dblclick();
  const img = os.window('viewer').getByRole('img', { name: 'dot.svg' });
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(40);
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
  await os.window('viewer').getByRole('button', { name: 'Picture menu' }).click();
  await page.getByRole('menuitem', { name: 'Set as wallpaper' }).click();
  await page.reload();
  await os.ready();
  await expect(page.locator('.fixed > img')).toHaveAttribute('src', /^blob:/);
});

test('terminal and Files see the same disk, and it survives a reload', async ({ os, page }) => {
  const files = await os.launch('Files', 'files');
  const term = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(term)).toContain('$');
  await os.shell(term, 'mkdir lab && echo "hello disk" > lab/readme.txt && ls');
  expect(await os.screen(term)).toContain('lab');
  await expect(files.getByRole('option', { name: 'lab' })).toBeVisible();
  await os.shell(term, 'cat lab/rea\t | wc -w');
  expect((await os.screen(term)).trimEnd().split('\n').at(-2)!.trim()).toBe('2');
  await os.shell(term, 'sudo reboot');
  expect(await os.screen(term)).toContain('command not found');
  await page.reload();
  await os.ready();
  await os.dock('Files').click();
  await expect(files.getByRole('option', { name: 'lab' })).toBeVisible();
});

test('editor saves, warns about unsaved work, and notices outside changes', async ({ os, page }) => {
  await os.launch('Text Editor', 'editor');
  const w = os.window('editor');
  const text = w.getByRole('textbox', { name: /^Contents of/ });
  await text.fill('draft one');
  await page.keyboard.press('Alt+q');
  await expect(w.getByRole('dialog')).toContainText('Save changes');
  await w.getByRole('button', { name: 'Cancel' }).click();
  await expect(text).toHaveValue('draft one');

  await page.keyboard.press('Control+s');
  await w.getByRole('textbox', { name: 'File name' }).fill('plan.txt');
  await page.keyboard.press('Enter');
  await expect(w.getByRole('heading', { name: 'plan.txt' })).toBeVisible();
  await text.fill('draft two');

  const term = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(term)).toContain('$');
  await os.shell(term, 'echo outside > Documents/plan.txt');
  await expect(w.getByText('changed somewhere else')).toBeVisible();
  await os.dock('Text Editor').click();
  await w.getByRole('button', { name: 'Reload it' }).click();
  await expect(text).toHaveValue('outside\n');
  await text.fill('final');
  await page.keyboard.press('Alt+q');
  await w.getByRole('button', { name: 'Discard' }).click();
  await expect(w).toHaveCount(0);
});

test('notes save themselves as files, even when closed mid-thought', async ({ os, page }) => {
  const w = await os.launch('Notes', 'notes');
  await w.getByRole('button', { name: 'New note' }).click();
  await expect(w.getByRole('textbox', { name: 'Note text' })).toHaveValue('');
  await w.getByRole('textbox', { name: 'Note text' }).pressSequentially('Groceries');
  await page.keyboard.press('Alt+q'); // well inside the autosave delay
  await expect(w).toHaveCount(0);
  await os.launch('Notes', 'notes');
  await expect(w.getByRole('list').getByRole('button', { name: /Groceries/ })).toBeVisible();
});

test('two tabs stay in step', async ({ os, page, context }) => {
  const w = await os.launch('Files', 'files');
  const other = await context.newPage();
  await other.goto('./');
  await other.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' }).click();
  await other.keyboard.press('Delete');
  await page.bringToFront();
  await w.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Trash' }).click();
  await expect(w.getByRole('option', { name: 'Welcome.md' })).toBeVisible();
});
