import { useEffect, useState, type RefObject } from 'react';
import type { FsEntry } from '@/fs/types';
import { vfs } from '@/system/filesystem';

/** Small copies of pictures, kept for this visit. A changed file has a new `rev` and so a new entry. */
const cache = new Map<string, string>();
const LIMIT = 300;
const SIDE = 128;
const MAX_SOURCE = 24_000_000;
const MAX_VECTOR = 200_000;

const remember = (key: string, url: string): string => {
  cache.set(key, url);
  // A Map keeps insertion order, so the first key is the oldest.
  const oldest = cache.keys().next().value;
  if (cache.size > LIMIT && oldest !== undefined) {
    URL.revokeObjectURL(cache.get(oldest)!);
    cache.delete(oldest);
  }
  return url;
};

async function make(path: string, mime: string, size: number): Promise<string | null> {
  const vector = mime === 'image/svg+xml';
  if (size > (vector ? MAX_VECTOR : MAX_SOURCE)) return null;
  const blob = new Blob([await vfs().readBytes(path) as BlobPart], { type: mime });
  // Shown through <img>, where a vector picture cannot run scripts or load anything.
  if (vector) return URL.createObjectURL(blob);
  const picture = await createImageBitmap(blob);
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.85));
  return small && URL.createObjectURL(small);
}

/** Two at a time, so a folder of photos never holds a dozen of them in memory at full size. */
let busy = 0;
const waiting: (() => void)[] = [];
async function turn<T>(work: () => Promise<T>): Promise<T> {
  if (busy >= 2) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try { return await work(); } finally { busy--; waiting.shift()?.(); }
}

export function useThumbnail(entry: Partial<FsEntry>, box: RefObject<Element | null>): string | null {
  const { id, rev, path, mime, size = 0 } = entry;
  const key = id && path && mime ? `${id}:${rev}` : '';
  const [made, setMade] = useState({ key: '', url: '' });
  useEffect(() => {
    if (!key || cache.has(key) || !box.current) return;
    let gone = false;
    const seen = new IntersectionObserver(([hit]) => {
      if (!hit?.isIntersecting) return;
      seen.disconnect();
      void turn(async () => {
        if (gone) return;
        const url = cache.get(key) ?? await make(path!, mime!, size);
        if (!url) return;
        if (!cache.has(key)) remember(key, url);
        if (!gone) setMade({ key, url });
      }).catch(() => undefined); // not a picture after all: the icon stays
    }, { rootMargin: '120px' });
    seen.observe(box.current);
    return () => { gone = true; seen.disconnect(); };
  }, [key, path, mime, size, box]);
  return cache.get(key) ?? (made.key === key && key ? made.url : null);
}
