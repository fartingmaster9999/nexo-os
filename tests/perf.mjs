/**
 * Measures the production build in dist/. Run `npm run build` first. Takes about half a minute.
 * Numbers depend on the machine; compare runs from the same one, and pass another build's folder
 * to measure that instead: `node tests/perf.mjs path/to/old-dist`.
 */
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = resolve(process.argv[2] ?? `${root}dist`);
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const percentile = (list, p) => list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * p)];
const report = {};

const release = JSON.parse(await readFile(`${dist}/release.json`, 'utf8'));
const zipped = async (names) => {
  let total = 0;
  for (const name of names) total += gzipSync(await readFile(`${dist}/${name}`)).length;
  return `${(total / 1024).toFixed(0)} kB`;
};
const assets = (await readdir(`${dist}/assets`)).map((name) => `assets/${name}`);
report['Core JS + CSS, gzip'] = await zipped(release.core);
// Every app is one script: all styles are part of the core.
report['Terminal, on first open, gzip'] = await zipped(assets.filter((a) => /TerminalApp/.test(a)));
report['Other apps in total, gzip'] = await zipped(assets.filter((a) => /App-/.test(a) && !/TerminalApp/.test(a)));
report['Parts, loaded once the desktop is idle, gzip'] = await zipped(assets.filter((a) => a.endsWith('.js') && !/App-/.test(a) && !release.core.includes(a)));
report['Everything, gzip'] = await zipped(assets.filter((a) => /\.(js|css)$/.test(a)));

const server = await preview({ root, configFile: false, build: { outDir: dist }, preview: { host: '127.0.0.1', port: 4276 }, logLevel: 'error' });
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

await cdp.send('Performance.enable');
/** Milliseconds the main thread has spent working, and how much of that was script. */
const work = async () => {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const of = (name) => metrics.find((m) => m.name === name).value * 1000;
  return { all: of('TaskDuration'), script: of('ScriptDuration') };
};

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

/** Frame times stop at the screen's refresh rate. The work behind each pointer move does not. */
async function effort(from, to) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + 8, from[1] + 8);
  const before = await work();
  for (let i = 1; i <= 200; i++) await page.mouse.move(...to(i));
  const after = await work();
  await page.mouse.up();
  return `${((after.script - before.script) / 200).toFixed(2)} ms script, ${((after.all - before.all) / 200).toFixed(2)} ms in all`;
}
{
  const box = await page.locator('.window[data-focused=true]').boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + 18];
  report['Work per pointer move, moving a window'] = await effort([x, y], (i) => [x + 150 * Math.sin(i / 14), y + 60 + 40 * Math.cos(i / 9)]);
  const now = await page.locator('.window[data-focused=true]').boundingBox();
  const [l, t] = [now.x + 1, now.y + 1];
  report['Work per pointer move, resizing a window'] = await effort([l, t], (i) => [l + 60 + 50 * Math.sin(i / 14), t + 60 + 50 * Math.cos(i / 9)]);
}

const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576; };
const open = async () => { await dock(page, 'Files').click({ button: 'middle' }); await page.waitForTimeout(250); };
const close = async () => { await page.locator('.window[data-focused=true]').getByRole('button', { name: 'Close', exact: true }).click(); await page.waitForTimeout(300); };
report['Script memory with those windows'] = `${(await heap()).toFixed(1)} MB`;
await open(); await close();
const before = await heap();
for (let i = 0; i < 12; i++) { await open(); await close(); }
report['Memory growth after 12 open and close cycles'] = `${(await heap() - before).toFixed(2)} MB`;

// A folder with a lot in it. The files are written straight to the disk's own database.
{
  const { context: other, page: big } = await boot(1);
  await big.evaluate(() => new Promise((done) => {
    const open = indexedDB.open('nexo-os-fs');
    open.onsuccess = () => {
      const tx = open.result.transaction(['nodes', 'contents'], 'readwrite');
      const nodes = tx.objectStore('nodes');
      nodes.getAll().onsuccess = (e) => {
        const parentId = e.target.result.find((n) => n.name === 'Downloads').id;
        for (let i = 0; i < 2000; i++) {
          const id = `perf-${i}`;
          nodes.put({ id, parentId, name: `Report ${i}.txt`, kind: 'file', size: 4, mime: 'text/plain', createdAt: i, modifiedAt: i, rev: 1 });
          tx.objectStore('contents').put(new Uint8Array([110, 101, 120, 111]), id);
        }
      };
      tx.oncomplete = () => { open.result.close(); done(); };
    };
  }));
  await dock(big, 'Files').click();
  await big.getByRole('option', { name: 'Downloads' }).waitFor();
  const time = (how) => big.evaluate((how) => new Promise((done) => {
    const from = performance.now();
    if (how === 'open') [...document.querySelectorAll('.window [role=option]')].find((o) => o.textContent.includes('Downloads')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const look = () => (document.querySelectorAll('.window [data-entry]').length >= 1000 ? requestAnimationFrame(() => setTimeout(() => done(performance.now() - from))) : setTimeout(look, 1));
    look();
  }), how);
  report['Opening a folder of 2,000 files'] = `${(await time('open')).toFixed(0)} ms`;
  // Storage is slow to settle after 2,000 writes, so one search on its own says little.
  await big.waitForTimeout(1500);
  const finds = [];
  for (let n = 1990; n < 1999; n++) {
    await big.keyboard.press('Control+Space');
    await big.waitForTimeout(250);
    // Timed in the page: Playwright would look through all 2,000 files on screen each time it checks.
    const found = big.evaluate((name) => new Promise((done) => {
      addEventListener('keydown', () => {
        const from = performance.now();
        const look = () => ([...document.querySelectorAll('#search-results [role=option]')].some((o) => o.textContent.includes(name)) ? done(Math.round(performance.now() - from)) : setTimeout(look, 1));
        look();
      }, { once: true, capture: true });
    }), `Report ${n}.txt`);
    await big.keyboard.type(`report ${n}`);
    finds.push(await found);
    await big.keyboard.press('Escape');
    await big.keyboard.press('Escape');
    await big.waitForTimeout(250);
  }
  finds.sort((x, y) => x - y);
  report['Finding one of them in Activities, median of 9'] = `${finds[4]} ms (${finds[0]} to ${finds[8]})`;
  await other.close();
}

console.table(report);
await browser.close();
await server.close();
