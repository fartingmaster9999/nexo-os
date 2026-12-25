/**
 * Checks a running Vercel deployment: npm run verify:staging -- https://<deployment>.vercel.app
 * It only reads. For a protected deployment, set VERCEL_AUTOMATION_BYPASS_SECRET in the shell; it
 * is sent to that one address and nowhere else, because redirects are never followed.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolveReleaseCdnBase } from '../delivery/cdn-base.ts';
import { headerRules, headersFor, pagePolicy } from '../delivery/headers.ts';

const TYPES = { html: 'text/html', js: 'javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', woff2: 'font/woff2', txt: 'text/plain' };
const [address] = process.argv.slice(2);
const origin = address && URL.canParse(address) ? new URL(address) : null;
if (!origin || !(origin.protocol === 'https:' || origin.hostname === '127.0.0.1')) {
  console.error('Give the https address of the deployment.');
  process.exit(2);
}

const problems = [];
const notes = [];
const expect = (ok, message) => { if (!ok) problems.push(message); };
const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
async function get(path) {
  const response = await fetch(new URL(path, origin), { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(20_000), headers: secret ? { 'x-vercel-protection-bypass': secret } : {} });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}
const sha384 = (body) => `sha384-${createHash('sha384').update(body).digest('base64')}`;
let rules = [];

function checkHeaders(path, { headers }) {
  for (const [name, value] of Object.entries(headersFor(rules, path))) {
    const sent = headers.get(name);
    if (sent === value) continue;
    // Vercel sends its own HSTS on *.vercel.app. A longer one does not make NexoOS less safe.
    if (name === 'Strict-Transport-Security' && Number(/max-age=(\d+)/.exec(sent ?? '')?.[1]) >= 31536000) {
      if (path === '/') notes.push(`Vercel replaced the HSTS header with: ${sent}`);
    } else problems.push(`${path}: ${name} is ${sent === null ? 'missing' : `"${sent}"`}, not "${value}"`);
  }
}

const first = await get('/release.json');
if (first.status !== 200) {
  console.error(`/release.json answered ${first.status}. ${[301, 302, 303, 307, 308, 401, 403].includes(first.status) ? 'The deployment is probably protected: see docs/STAGING.md.' : 'This is not a NexoOS deployment.'}`);
  process.exit(1);
}
const release = JSON.parse(first.body.toString());
if (release.cdnBase !== null) {
  const { nexo } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  expect(release.cdnBase === resolveReleaseCdnBase(nexo.cdnBase, release.version), `The page uses ${release.cdnBase}, which is not this project's CDN folder for version ${release.version}`);
}

// Every file is there, unchanged, with the right type and headers.
const hashes = { ...Object.fromEntries(Object.entries(release.files).map(([file, { integrity }]) => [file, integrity])), ...release.extras };
const paths = ['/', '/index.html', '/sw.js', '/release.json', ...Object.keys(hashes).map((file) => `/${file}`)];
const got = Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await get(path)])));
// The page's one inline script is the import map with the hashes. The policy must allow it and nothing else.
const map = /<script type="importmap">([^<]*)<\/script>/.exec(got['/'].body.toString())?.[1];
rules = headerRules(release.cdnBase, pagePolicy(release.cdnBase, map ? [`sha256-${createHash('sha256').update(map).digest('base64')}`] : []));
for (const [path, response] of Object.entries(got)) {
  expect(response.status === 200, `${path} answered ${response.status}`);
  if (response.status !== 200) continue;
  const type = response.headers.get('content-type') ?? '';
  expect(type.includes(TYPES[path === '/' ? 'html' : path.split('.').pop()]), `${path} has the type "${type}"`);
  const hash = hashes[path.slice(1)];
  if (hash) expect(sha384(response.body) === hash, `${path} is not the file that was built`);
  checkHeaders(path, response);
}
const html = got['/'].body.toString();
expect(html.includes(`<meta name="nexo-release" content="${release.id}" />`) && got['/sw.js'].body.includes(`"id":"${release.id}"`), 'The page, sw.js and release.json are not from the same build');
expect(!/vercel/i.test(html), 'Vercel added something to the page. Turn off the Vercel Toolbar: see docs/STAGING.md');

// What does not exist: a missing file is an error, and any other address leads to the desktop.
for (const path of ['/assets/missing-00000000.js', '/assets/missing', '/missing.js', '/folder/missing.css', '/sw.js.map']) {
  const { status, headers } = await get(path);
  expect(status === 404, `${path} answered ${status}, not 404`);
  if (path.startsWith('/assets/') && path.endsWith('.js') && /immutable|max-age=[1-9]/.test(headers.get('cache-control') ?? '')) notes.push('Browsers may remember a missing file under /assets/ for a year. See "Rolling back" in docs/STAGING.md');
}
for (const path of ['/files', '/files/documents/', '/_headers']) {
  const { status, headers } = await get(path);
  const target = headers.get('location');
  expect([302, 307].includes(status) && target !== null && new URL(target, origin).href === new URL('/', origin).href, `${path} answered ${status}, not a temporary redirect to /`);
}

if (existsSync('dist/release.json')) {
  const local = JSON.parse(readFileSync('dist/release.json', 'utf8')).id;
  if (local !== release.id) notes.push(`Your own dist/ is release ${local}`);
}
for (const note of notes) console.log(`Note: ${note}`);
for (const problem of problems) console.error(`Problem: ${problem}`);
console.log(problems.length ? `${problems.length} problems on ${origin.host}.` : `${origin.host} serves release ${release.id} (${release.cdnBase ? 'CDN' : 'self-hosted'} build): ${paths.length} addresses, headers, caching and fallback are right.`);
process.exitCode = problems.length ? 1 : 0;
