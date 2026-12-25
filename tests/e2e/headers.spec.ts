import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** The test servers send exactly what each build puts in release.json and _headers. */
const builds = [['self-hosted', 'http://127.0.0.1:4273/', 'dist-e2e'], ['CDN', 'http://127.0.0.1:4275/', 'dist-e2e-cdn']] as const;

for (const [name, url, dir] of builds) {
  test(`${name}: the page, the headers and _headers agree`, async ({ request }) => {
    const response = await request.get(url);
    const sent = response.headers();
    const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(await response.text())![1]!;
    expect(sent['content-security-policy']).toBe(`${meta}; frame-ancestors 'none'`);
    const file = readFileSync(new URL(`../../${dir}/_headers`, import.meta.url), 'utf8');
    for (const header of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy', 'Origin-Agent-Cluster']) {
      expect(file).toContain(`${header}: ${sent[header.toLowerCase()]}\n`);
    }
    expect(sent['cross-origin-embedder-policy']).toBeUndefined();
    // A file of this build is kept for a year. A missing one must be asked for again.
    const { files } = JSON.parse(readFileSync(new URL(`../../${dir}/release.json`, import.meta.url), 'utf8')) as { files: Record<string, unknown> };
    expect((await request.get(`${url}${Object.keys(files)[0]}`)).headers()['cache-control']).toContain('immutable');
    const missing = await request.get(`${url}assets/gone.js`);
    expect(missing.status()).toBe(404);
    expect(missing.headers()['cache-control'] ?? '').not.toContain('immutable');
  });

  test(`${name}: cannot be framed, while full screen, clipboard and web pages still work`, async ({ page, context, browserName }) => {
    const blocked: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy|Permissions policy/i.test(m.text())) blocked.push(m.text()); });
    await page.goto(url);
    const dock = page.getByRole('navigation', { name: 'Dock' });
    await expect(dock).toBeVisible();
    await page.mouse.click(700, 500);
    // Playwright's own Chromium has no way to ask the user, so it needs the answer beforehand. The
    // headers are still tested: a permission they turn off cannot be granted.
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-write'], { origin: url });
    // Copy as an app does, right after a click, then paste as a person does. WebKit has no clipboard
    // of its own here: it would overwrite the one of whoever runs this.
    if (browserName !== 'webkit') await page.evaluate(() => navigator.clipboard.writeText('copied.example'));
    await dock.getByRole('button', { name: /^Browser/ }).click();
    if (browserName !== 'webkit') {
      await page.getByLabel('Address').press('ControlOrMeta+V');
      await expect(page.getByLabel('Address')).toHaveValue(/copied\.example/);
    }
    await page.mouse.click(700, 860);
    expect(await page.evaluate(async () => { await document.documentElement.requestFullscreen(); const on = document.fullscreenElement !== null; await document.exitFullscreen(); return on; })).toBe(true);
    // An https site inside the Browser app, answered here so the test needs no internet.
    await context.route('https://site.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>A real site</h1>' }));
    await page.getByLabel('Address').fill('http://site.example/');
    await page.getByLabel('Address').press('Enter');
    await expect.poll(() => page.frames().find((f) => f.url() === 'https://site.example/')?.locator('h1').innerText().catch(() => '')).toBe('A real site');
    expect(blocked).toEqual([]);

    // Another site framing NexoOS: the browser asks for the page, then refuses to show or run it.
    const outside = await context.newPage();
    const asked: string[] = [];
    outside.on('request', (r) => { if (r.url().startsWith(url)) asked.push(new URL(r.url()).pathname); });
    await outside.route('http://attacker.example/', (route) => route.fulfill({ contentType: 'text/html', body: `<iframe src="${url}"></iframe>` }));
    await outside.goto('http://attacker.example/');
    await outside.waitForTimeout(800);
    expect(asked).toEqual(['/']);
  });
}

test('the policy reaches one pinned folder of the CDN, not the rest of it', async ({ page }) => {
  // The stand-in CDN is a whole origin, so narrow it to a folder the way a real release is.
  const { pagePolicy } = await import('../../delivery/headers.ts');
  const policy = pagePolicy('http://127.0.0.1:4274/gh/o/r@v1.0.0/dist/');
  await page.route('http://127.0.0.1:4274/**', (route) => route.fulfill({ contentType: 'text/javascript', body: `window.ran = [...(window.ran ?? []), ${JSON.stringify(new URL(route.request().url()).pathname)}]` }));
  await page.route('http://page.example/', (route) => route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: ['r@v1.0.0/dist/a.js', 'r@v1.0.0/dist-evil/a.js', 'r@v1.0.1/dist/a.js', 'evil@v1.0.0/dist/a.js'].map((p) => `<script src="http://127.0.0.1:4274/gh/o/${p}"></script>`).join('') }));
  await page.goto('http://page.example/');
  expect(await page.evaluate(() => (window as unknown as { ran: string[] }).ran)).toEqual(['/gh/o/r@v1.0.0/dist/a.js']);
});
