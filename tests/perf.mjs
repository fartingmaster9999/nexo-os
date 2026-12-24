/**
 * Measures the production build in dist/. Run `npm run build` first. Takes about half a minute.
 * Numbers depend on the machine; compare runs from the same one.
 */
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const percentile = (list, p) => list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * p)];
const report = {};

const release = JSON.parse(await readFile(`${root}dist/release.json`, 'utf8'));
const zipped = async (names) => {
  let total = 0;
  for (const name of names) total += gzipSync(await readFile(`${root}dist/${name}`)).length;
  return `${(total / 1024).toFixed(0)} kB`;
};
const assets = (await readdir(`${root}dist/assets`)).map((name) => `assets/${name}`);
report['Core JS + CSS, gzip'] = await zipped(release.core);
// Every app is one script: all styles are part of the core.
report['Terminal, on first open, gzip'] = await zipped(assets.filter((a) => /TerminalApp/.test(a)));
report['Other apps in total, gzip'] = await zipped(assets.filter((a) => /App-/.test(a) && !/TerminalApp/.test(a)));

const server = await preview({ root, preview: { port: 4276 }, logLevel: 'error' });
const url = 'http://127.0.0.1:4276/';
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
const dock = (page, name) => page.getByRole('navigation', { name: 'Dock' }).getByRole('button', { name: new RegExp(`^${name}`) });

async function boot(slowdown) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  if (slowdown > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  await page.addInitScript(() => {
    new MutationObserver((_, o) => {
      if (document.querySelector('nav[aria-label=Dock]')) { o.disconnect(); requestAnimationFrame(() => { window.__ready = performance.now(); }); }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(url);
  const ready = await (await page.waitForFunction(() => window.__ready)).jsonValue();
  return { context, page, ready };
}
async function bootTimes(slowdown) {
  const times = [];
  for (let i = 0; i < 5; i++) { const { context, ready } = await boot(slowdown); times.push(ready); await context.close(); }
  return `${median(times).toFixed(0)} ms`;
}
report['Desktop visible, first visit'] = await bootTimes(1);
report['Desktop visible, CPU slowed 4x'] = await bootTimes(4);

const { context, page } = await boot(1);
const cdp = await context.newCDPSession(page);
const names = ['Files', 'Terminal', 'Text Editor', 'Notes', 'Calculator', 'Arcade', 'Nexo AI', 'Settings'];
for (const name of names) { await dock(page, name).click(); await page.waitForTimeout(500); }
report['Windows open for the drag test'] = await page.locator('.window').count();

async function drag(slowdown) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  const box = await page.locator('.window[data-focused=true]').boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + 18];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(() => {
    window.__frames = []; let last = performance.now(); window.__run = true;
    const tick = (now) => { window.__frames.push(now - last); last = now; if (window.__run) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  for (let i = 0; i <= 180; i++) await page.mouse.move(x + 180 * Math.sin(i / 14), y + 80 + 60 * Math.cos(i / 9));
  await page.mouse.up();
  const frames = (await page.evaluate(() => { window.__run = false; return window.__frames; })).slice(2);
  return `median ${median(frames).toFixed(1)} ms, 95th percentile ${percentile(frames, 0.95).toFixed(1)} ms, ${frames.length} frames`;
}
report['Frame time while dragging'] = await drag(1);
report['Frame time while dragging, CPU slowed 4x'] = await drag(4);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576; };
const open = async () => { await dock(page, 'Files').click({ button: 'middle' }); await page.waitForTimeout(250); };
const close = async () => { await page.locator('.window[data-focused=true]').getByRole('button', { name: 'Close', exact: true }).click(); await page.waitForTimeout(300); };
report['Script memory with those windows'] = `${(await heap()).toFixed(1)} MB`;
await open(); await close();
const before = await heap();
for (let i = 0; i < 12; i++) { await open(); await close(); }
report['Memory growth after 12 open and close cycles'] = `${(await heap() - before).toFixed(2)} MB`;

console.table(report);
await browser.close();
await server.close();
