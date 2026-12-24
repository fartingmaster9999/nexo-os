/** Writes vercel.json from delivery/vercel.ts. With --check, only makes sure that it is up to date. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { vercelConfig } from '../delivery/vercel.ts';

const path = new URL('../vercel.json', import.meta.url);
const text = `${JSON.stringify(vercelConfig(), null, 2)}\n`;
if (!process.argv.includes('--check')) {
  writeFileSync(path, text);
  console.log('Wrote vercel.json.');
} else if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
  console.error('vercel.json does not match delivery/vercel.ts. Run "npm run headers:vercel".');
  process.exitCode = 1;
}
