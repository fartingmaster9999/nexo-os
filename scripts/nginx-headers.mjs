/** Prints nginx rules for the build in dist/, with the same headers as dist/_headers. */
import { readFileSync } from 'node:fs';
import { toNginx } from '../delivery/headers.ts';

const { headers, version, id } = JSON.parse(readFileSync(new URL('../dist/release.json', import.meta.url), 'utf8'));
console.log(`# NexoOS ${version} (${id}). Generated: run again for every build, since the policy changes with it.\n${toNginx(headers)}`);
