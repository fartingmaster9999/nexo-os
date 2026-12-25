import { vfs } from '@/system/filesystem';

const SIDE = 128;
const MAX_SOURCE = 24_000_000;
const MAX_VECTOR = 200_000;

/** A small copy of a picture, as an address to show it from. Null if it is too large to try. */
export async function makeThumbnail(path: string, mime: string, size: number): Promise<string | null> {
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
