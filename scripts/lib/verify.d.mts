export function listFiles(dir: string): string[];
export function fingerprint(dir: string): string;
export function verifyDist(build: { dist: string; publicDir: string; version: string; cdnBase: string | null }): string[];
