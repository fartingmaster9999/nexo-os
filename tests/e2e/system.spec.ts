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

test('apps without a place in the dock pass automated accessibility checks', async ({ os, page }) => {
  for (const [name, id, tabs] of [['Clock', 'clock', ['Stopwatch', 'World']], ['Sketch', 'sketch', []], ['System Monitor', 'monitor', ['Performance', 'Storage']], ['Set up and learn', 'guide', []]] as [string, string, string[]][]) {
    await page.keyboard.press('Control+Space');
    await page.keyboard.type(name);
    await page.getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
    const w = os.window(id);
    await expect(w.getByRole('status', { name: /^Loading/ })).toHaveCount(0);
    await audit(os, name);
    for (const tab of tabs) { await w.getByRole('radio', { name: tab }).click(); await audit(os, `${name}, ${tab}`); }
    await w.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(w).toHaveCount(0);
  }
});

test('search results, Quick Look, history and Nexo AI pass automated accessibility checks', async ({ os, page }) => {
  await page.keyboard.press('Control+Space');
  await page.keyboard.type('welcome');
  await expect(page.getByRole('option', { name: /Welcome\.md/ })).toBeVisible();
  await audit(os, 'search');
  await page.keyboard.press('Enter');
  const editor = os.window('editor');
  await editor.getByRole('button', { name: 'Preview' }).click();
  await page.keyboard.press('ControlOrMeta+f');
  await audit(os, 'editor with preview and find');
  await editor.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' }).click();
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog', { name: /^Quick Look/ })).toContainText('Try this first');
  await audit(os, 'quick look');
  await page.keyboard.press('Escape');
  const w = await os.launch('Nexo AI', 'nexo-ai');
  await w.getByLabel('Ask Nexo AI').fill('turn on night light');
  await page.keyboard.press('Enter');
  await expect(w.getByRole('button', { name: 'Do it' })).toBeVisible();
  await audit(os, 'a plan');
  for (const tab of ['Routines', 'Activity']) { await w.getByRole('radio', { name: tab }).click(); await audit(os, `Nexo AI, ${tab}`); }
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

test('erasing reaches every file, folder, setting and open tab', async ({ os, page, context }) => {
  await page.evaluate(() => { localStorage.setItem('someone.else', 'keep'); });
  await page.evaluate(() => new Promise((resolve) => { const r = indexedDB.open('someone-else', 1); r.onsuccess = () => { r.result.close(); resolve(null); }; }));
  const term = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(term)).toContain('$');
  await os.shell(term, 'echo top > /top.txt; mkdir -p /custom/deep /home/other; echo x > /custom/deep/file; echo y > /home/other/file; echo z > ~/Documents/Notes/secret.md; echo e > /etc/extra; mkdir ~/Desktop/mine');

  // A second tab, with an unsaved document and a note, about to write both back.
  const other = await context.newPage();
  await other.goto('http://127.0.0.1:4273/');
  const dock = other.getByRole('navigation', { name: 'Dock' });
  await dock.getByRole('button', { name: /^Text Editor/ }).click();
  await other.getByLabel('Contents of Untitled').fill('unsaved');
  await dock.getByRole('button', { name: /^Notes/ }).click();
  await other.getByLabel('Note text').fill('stale note');
  const asked: string[] = [];
  other.on('dialog', (d) => { asked.push(d.type()); void d.accept(); });

  await page.bringToFront();
  const w = await os.launch('Settings', 'settings');
  await w.getByRole('radio', { name: 'Amber' }).click();
  await w.getByRole('button', { name: 'Storage' }).click();
  await w.getByRole('button', { name: 'Erase…' }).click();
  await Promise.all([page.waitForEvent('load'), other.waitForEvent('load'), w.getByRole('button', { name: 'Erase everything' }).click()]);
  await os.ready();
  await expect(dock).toBeVisible();
  expect(asked).toEqual([]);
  await expect(other.locator('.window')).toHaveCount(0);
  await other.close(); // saves its session on the way out
  await page.waitForTimeout(700); // longer than the note's autosave delay

  await expect(page.locator('.window')).toHaveCount(0);
  const again = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(again)).toContain('$');
  await os.shell(again, 'clear');
  await os.shell(again, 'find /');
  expect((await os.screen(again)).split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/')).sort()).toEqual([
    '/', '/etc', '/etc/os-release', '/home', '/home/nexo', '/home/nexo/.trash', '/home/nexo/Desktop', '/home/nexo/Desktop/Welcome.md', '/home/nexo/Documents', '/home/nexo/Documents/Notes', '/home/nexo/Documents/Notes/First note.md', '/home/nexo/Downloads', '/home/nexo/Pictures', '/tmp',
  ]);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#2589ff');
  expect(await page.evaluate(() => localStorage.getItem('nexo.settings'))).toBeNull();
  // Data that is not NexoOS's stays.
  expect(await page.evaluate(() => localStorage.getItem('someone.else'))).toBe('keep');
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort())).toEqual(['nexo-os-fs', 'someone-else']);
});

test('a tab that never hears about the erase still cannot bring anything back', async ({ os, page, context }) => {
  const other = await context.newPage();
  await other.addInitScript(() => { class Deaf { postMessage() {} close() {} } Object.assign(window, { BroadcastChannel: Deaf }); });
  await other.goto('http://127.0.0.1:4273/');
  await other.getByRole('navigation', { name: 'Dock' }).getByRole('button', { name: /^Notes/ }).click();
  await expect(other.getByLabel('Note text')).toHaveValue(/First note/);
  await page.bringToFront();
  const w = await os.launch('Settings', 'settings');
  await w.getByRole('button', { name: 'Storage' }).click();
  await w.getByRole('button', { name: 'Erase…' }).click();
  await Promise.all([page.waitForEvent('load'), w.getByRole('button', { name: 'Erase everything' }).click()]);
  await os.ready();
  // Its first attempt to save is refused, and makes it restart too.
  await Promise.all([other.waitForEvent('load'), other.getByLabel('Note text').fill('stale note')]);
  await expect(other.locator('.window')).toHaveCount(0);
  const term = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(term)).toContain('$');
  await os.shell(term, 'cat ~/Documents/Notes/*.md');
  expect(await os.screen(term)).toContain('Notes are plain Markdown');
  expect(await os.screen(term)).not.toContain('stale');
});

test('files drag from anywhere on the disk, and drags from other pages are ignored', async ({ os, page, browserName }) => {
  const term = await os.launch('Terminal', 'terminal');
  await expect.poll(() => os.screen(term)).toContain('$');
  await os.shell(term, 'echo hi > /top.txt; cd /');
  await os.shell(term, 'open /');
  const files = os.window('files');
  await expect(files.getByRole('option', { name: 'top.txt' })).toBeVisible();

  // What a hostile page would have to offer: the right type, and a guess at real paths.
  const forged = await page.evaluateHandle(() => { const d = new DataTransfer(); d.setData('application/x-nexo-paths', JSON.stringify(['/home/nexo/Desktop/Welcome.md', '/top.txt'])); return d; });
  for (const type of ['dragenter', 'dragover', 'drop']) await os.dock('Trash').dispatchEvent(type, { dataTransfer: forged });
  await files.getByRole('option', { name: 'tmp' }).dispatchEvent('drop', { dataTransfer: forged });
  await page.waitForTimeout(300);
  await expect(os.dock('Trash')).toHaveAccessibleName('Trash, empty');
  await expect(files.getByRole('option', { name: 'top.txt' })).toBeVisible();

  test.skip(browserName === 'webkit' && process.platform === 'win32', 'WebKit on Windows drops custom drag data, on any page');
  await files.getByRole('option', { name: 'top.txt' }).dragTo(files.getByRole('option', { name: 'tmp' }));
  await expect(files.getByRole('option', { name: 'top.txt' })).toHaveCount(0);
  await os.launch('Terminal', 'terminal');
  await os.shell(term, 'clear');
  await os.shell(term, 'ls /tmp');
  expect(await os.screen(term)).toMatch(/top\.txt/);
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

test('phone: holding a finger still opens the menu, where the browser does not say so itself', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4273/');
  const icon = page.getByRole('group', { name: 'Desktop' }).getByRole('button', { name: 'Welcome.md' });
  const touch = (type: string, dx = 0) => icon.evaluate((el, [type, dx]) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: x + width / 2 + (dx as number), clientY: y + height / 2 };
    el.dispatchEvent(type === 'click' ? new MouseEvent('click', { ...at, detail: 1 }) : new PointerEvent(type as string, { ...at, pointerId: 7, isPrimary: true, pointerType: 'touch' }));
  }, [type, dx] as const);
  const menu = page.getByRole('menu');
  // A finger that moves is dragging or scrolling.
  await touch('pointerdown');
  await touch('pointermove', 30);
  await page.waitForTimeout(900);
  await expect(menu).toHaveCount(0);
  await touch('pointercancel');
  await touch('pointerdown');
  await expect(menu.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible();
  // Letting go does not open the file as well.
  await touch('pointerup');
  await touch('click');
  await expect(menu).toBeVisible();
  await expect(page.locator('.window')).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Version history…' }).tap();
  await expect(page.getByRole('dialog', { name: /^Version history/ })).toBeVisible();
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
