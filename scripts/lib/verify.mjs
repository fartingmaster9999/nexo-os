/** Checks that a finished build contains exactly what it should, and says exactly what it does. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { headerRules, toHeadersFile } from '../../delivery/headers.ts';

/** Every file below `dir`, with forward slashes, sorted. */
export const listFiles = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }) : [])
  .filter((item) => !item.isDirectory()).map((item) => relative(dir, join(item.parentPath, item.name)).replaceAll('\\', '/')).sort();

const sha384 = (path) => `sha384-${createHash('sha384').update(readFileSync(path)).digest('base64')}`;
/** One line per file. Two builds are the same exactly when these are. */
export const fingerprint = (dir) => listFiles(dir).map((file) => `${sha384(join(dir, file))} ${file}`).join('\n');

const SECRETS = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_\w{40}|\bAKIA[0-9A-Z]{16}\b|\bnpm_[A-Za-z0-9]{36}|\bsk-[A-Za-z0-9_-]{32}|\bxox[abp]-[\w-]{20}/;

/** Returns every problem found; an empty list means the build is good. */
export function verifyDist({ dist, publicDir, version, cdnBase }) {
  const problems = [];
  const expect = (ok, message) => { if (!ok) problems.push(message); };
  const text = (file) => readFileSync(join(dist, file), 'utf8');
  const present = listFiles(dist);
  for (const file of ['index.html', 'sw.js', 'release.json', '_headers']) if (!present.includes(file)) return [`dist/${file} is missing`];

  const release = JSON.parse(text('release.json'));
  expect(release.version === version, `Built for version ${release.version}, not ${version}`);
  expect(release.cdnBase === cdnBase, `Built for the CDN ${release.cdnBase}, not ${cdnBase}`);

  // Exactly the generated files and the public ones: nothing missing, nothing extra, nothing changed.
  const hashes = { ...Object.fromEntries(Object.entries(release.files).map(([f, v]) => [f, v.integrity])), ...release.extras };
  const expected = new Set([...Object.keys(hashes), 'index.html', 'sw.js', 'release.json', '_headers']);
  for (const file of present) expect(expected.has(file), `Unexpected file: dist/${file}`);
  for (const [file, hash] of Object.entries(hashes)) expect(present.includes(file) && sha384(join(dist, file)) === hash, `Missing or altered: dist/${file}`);
  const generated = (file) => cdnBase !== null && (file === 'integrity-probe.js' || /^cdn-loader-[0-9a-f]{8}\.js$/.test(file));
  const shared = Object.keys(release.extras).filter((file) => !generated(file)).sort();
  expect(shared.join() === listFiles(publicDir).join(), `public/ holds ${listFiles(publicDir).join(', ')} but the build has ${shared.join(', ')}`);
  for (const file of shared) expect(existsSync(join(publicDir, file)) && sha384(join(publicDir, file)) === release.extras[file], `dist/${file} differs from public/${file}`);

  const html = text('index.html');
  expect(html.includes(`<meta name="nexo-release" content="${release.id}" />`) && text('sw.js').includes(`"id":"${release.id}"`), 'index.html and sw.js are not from the same build');
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
  const rules = JSON.stringify(headerRules(cdnBase, policy, Object.keys(release.files).sort()));
  expect(policy && JSON.stringify(release.headers) === rules && text('_headers') === toHeadersFile(JSON.parse(rules)), 'The security policy in index.html does not match the headers');
  // The page and its loader may name one other place: the pinned CDN folder.
  const origin = cdnBase && new URL(cdnBase).origin;
  for (const file of ['index.html', 'sw.js', '_headers']) {
    for (const [url] of text(file).matchAll(/https?:\/\/[^\s"'<>;,)]+/g)) expect(cdnBase !== null && (url.startsWith(cdnBase) || (file === 'index.html' && url === origin)), `dist/${file} refers to ${url}`);
  }
  for (const file of present.filter((f) => !f.endsWith('.woff2'))) expect(!SECRETS.test(text(file)), `dist/${file} looks like it contains a secret`);
  return problems;
}
