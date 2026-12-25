/**
 * Checks that the CDN serves a published release exactly: npm run verify:cdn -- v0.1.0
 * It refuses to ask for a release whose tag is not on origin yet. Being the first to ask also makes
 * the CDN fetch and keep the files, so the first visitor does not have to wait for that.
 */
import { createHash } from 'node:crypto';
import { withPublished } from './lib/published.mjs';

const TYPES = { js: 'javascript', css: 'text/css', woff2: 'font/woff2' };
const get = async (url) => {
  const response = await fetch(url, { redirect: 'manual', headers: { Origin: 'https://nexo.invalid' }, signal: AbortSignal.timeout(60_000) });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
};

async function check({ cdnBase, release }) {
  const problems = [];
  const files = Object.entries(release.files);
  const queue = [...files];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [file, { integrity }] = next;
      const expect = (ok, message) => { if (!ok) problems.push(`${file} ${message}`); };
      try {
        const { status, headers, body } = await get(cdnBase + file);
        if (status !== 200) { problems.push(`${file} answered ${status}`); continue; }
        expect(`sha384-${createHash('sha384').update(body).digest('base64')}` === integrity, 'is not the file in the release');
        expect((headers.get('content-type') ?? '').includes(TYPES[file.split('.').pop()]), `has the type "${headers.get('content-type')}"`);
        // Without this the browser may not check a hash on a file from another site.
        expect(headers.get('access-control-allow-origin') === '*', 'cannot be read by other sites');
        expect(/immutable/.test(headers.get('cache-control') ?? ''), 'is not cached for good');
      } catch (error) {
        problems.push(`${file} could not be downloaded: ${error.message}`);
      }
    }
  }));
  for (const problem of problems) console.error(`Problem: ${problem}`);
  console.log(problems.length ? `${problems.length} problems at ${cdnBase}. Do not deploy.` : `${cdnBase} serves all ${files.length} files of release ${release.id} unchanged.`);
  process.exitCode = problems.length ? 1 : 0;
}

try {
  await withPublished(process.argv[2], check);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
