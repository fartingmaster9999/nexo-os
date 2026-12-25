import { useRef } from 'react';
import { cx } from './cx';
import type { FsEntry } from '@/fs/types';
import { isImageMime } from '@/fs/mime';
import { TRASH, extname } from '@/fs/path';
import { useThumbnail } from './thumbnails';
import { DocumentIcon, FilesIcon, TrashIcon, ViewerIcon } from './app-icons';

const TINTS: Record<string, string> = {
  'text/markdown': '#54a6ff', 'application/json': '#fbbf57', 'text/html': '#ff9d5c', 'text/css': '#67e3f5',
  'text/javascript': '#ffd875', 'text/typescript': '#7cb8ff', 'text/x-python': '#4fd8a9', 'text/x-shellscript': '#4fd8a9',
};

type Entry = Pick<FsEntry, 'kind' | 'mime' | 'path'> & Partial<Pick<FsEntry, 'id' | 'rev' | 'size'>>;

export function FileIcon({ entry, size = 40, className }: { entry: Entry; size?: number; className?: string }) {
  if (entry.path === TRASH) return <TrashIcon size={size} className={className} />;
  if (entry.kind === 'directory') return <FilesIcon size={size} className={className} />;
  if (isImageMime(entry.mime)) return <Thumbnail entry={entry} size={size} className={className} />;
  return <DocumentIcon size={size} className={className} label={extname(entry.path).slice(1)} tint={TINTS[entry.mime] ?? '#a3adbd'} />;
}

/** A picture shows itself, once it has scrolled into view and been read. */
function Thumbnail({ entry, size, className }: { entry: Entry; size: number; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const url = useThumbnail(entry, box);
  return (
    <span ref={box} className={cx('grid shrink-0 place-items-center', className)} style={{ width: size, height: size }}>
      {url ? <img src={url} alt="" draggable={false} className="max-h-full max-w-full rounded-[3px] shadow-[0_0_0_1px_#ffffff2e,0_2px_6px_#0008]" /> : <ViewerIcon size={size} />}
    </span>
  );
}
