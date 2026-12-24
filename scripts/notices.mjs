/**
 * Collects the licenses of everything shipped to users into public/, so every build carries them.
 * With --check, only makes sure that the file is up to date.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(root + path, 'utf8');
const seen = new Set();
const visit = (name) => {
  if (seen.has(name) || !existsSync(`${root}node_modules/${name}/package.json`)) return;
  seen.add(name);
  Object.keys(JSON.parse(read(`node_modules/${name}/package.json`)).dependencies ?? {}).forEach(visit);
};
Object.keys(JSON.parse(read('package.json')).dependencies).forEach(visit);

const sections = [...seen].sort().map((name) => {
  const { version, license } = JSON.parse(read(`node_modules/${name}/package.json`));
  const text = read(`node_modules/${name}/LICENSE`).replaceAll('\r\n', '\n').split('\n').map((line) => line.trimEnd()).join('\n').trim();
  return `${name} ${version} (${license})\n\n${text}`;
});
const rule = `\n\n${'-'.repeat(78)}\n\n`;
const path = 'public/third-party-notices.txt';
const text = `NexoOS\n\n${read('LICENSE').replaceAll('\r\n', '\n').trim()}${rule}NexoOS includes the following third-party software and fonts.${rule}${sections.join(rule)}\n`;
if (!process.argv.includes('--check')) {
  writeFileSync(root + path, text);
  console.log(`Wrote notices for ${sections.length} packages.`);
} else if (!existsSync(root + path) || read(path) !== text) {
  console.error(`${path} is out of date. Run "npm run notices".`);
  process.exitCode = 1;
}
