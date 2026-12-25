import { test as base, expect, type ConsoleMessage, type Locator, type Page } from '@playwright/test';

/** WebKit reports a hint meant for Android keyboards as an error. Everything else counts. */
export const isError = (m: ConsoleMessage) => m.type() === 'error' && m.text() !== 'Viewport argument key "interactive-widget" not recognized and ignored.';

export class Desktop {
  constructor(readonly page: Page) {}
  readonly errors: string[] = [];

  async open(url = './') {
    this.page.on('pageerror', (e) => this.errors.push(e.message));
    this.page.on('console', (m) => { if (isError(m)) this.errors.push(m.text()); });
    await this.page.goto(url);
    await this.ready();
  }
  /** Start again. Fonts first: Firefox reports a download cut short as an error. */
  async reload() {
    await this.page.evaluate(() => document.fonts.ready.then(() => undefined));
    await this.page.reload();
    await this.ready();
  }
  async ready() {
    await expect(this.page.getByRole('navigation', { name: 'Dock' })).toBeVisible();
    await expect(this.page.locator('#boot')).toHaveCount(0);
  }
  dock(name: string): Locator {
    return this.page.getByRole('navigation', { name: 'Dock' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
  }
  window(app: string): Locator {
    return this.page.locator(`.window[data-app="${app}"]:not([data-closing="true"])`);
  }
  async launch(name: string, app: string): Promise<Locator> {
    await this.dock(name).click();
    const w = this.window(app).last();
    await expect(w).toHaveAttribute('data-focused', 'true');
    await expect(w.getByRole('status', { name: /^Loading/ })).toHaveCount(0);
    return w;
  }
  /** Bounds once any running animation has finished. */
  async settled(w: Locator) {
    let last = '';
    let still = 0;
    await expect.poll(async () => {
      const now = JSON.stringify(await w.boundingBox());
      still = now === last ? still + 1 : 0;
      last = now;
      return still;
    }, { intervals: [80] }).toBeGreaterThanOrEqual(3);
    return JSON.parse(last) as { x: number; y: number; width: number; height: number };
  }
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, release = true) {
    await this.page.mouse.move(from.x, from.y);
    await this.page.mouse.down();
    await this.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await this.page.mouse.move(to.x, to.y, { steps: 4 });
    if (release) await this.page.mouse.up();
  }
  /** Type into the terminal and wait for the prompt to come back. */
  async shell(w: Locator, line: string) {
    await this.page.keyboard.type(line);
    // Until the line shows, the screen still ends with the old prompt.
    const flat = (text: string) => text.replace(/\s/g, '');
    const typed = flat(line.split('\t').at(-1)!); // Tab rewrites what came before it
    await expect.poll(async () => flat(await this.screen(w)).endsWith(typed), `typed: ${line}`).toBe(true);
    await this.page.keyboard.press('Enter');
    await expect.poll(async () => (await this.screen(w)).trimEnd().endsWith('$')).toBe(true);
  }
  screen(w: Locator): Promise<string> {
    return w.locator('.xterm-rows').innerText().then((t) => t.replace(/\u00a0/g, ' '));
  }
}

/** Holds back every read of the filesystem until the returned function is called. */
export async function holdFiles(page: Page) {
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

export const test = base.extend<{ os: Desktop }>({
  os: async ({ page }, use) => {
    const os = new Desktop(page);
    await os.open();
    await use(os);
    expect(os.errors, 'browser console errors').toEqual([]);
  },
});
export { expect };
