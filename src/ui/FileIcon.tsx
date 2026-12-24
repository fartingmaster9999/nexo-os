import type { FsEntry } from '@/fs/types';
import { isImageMime } from '@/fs/mime';
import { TRASH, extname } from '@/fs/path';
import { DocumentIcon, FilesIcon, TrashIcon, ViewerIcon } from './app-icons';

const TINTS: Record<string, string> = {
  'text/markdown': '#54a6ff', 'application/json': '#fbbf57', 'text/html': '#ff9d5c', 'text/css': '#67e3f5',
  'text/javascript': '#ffd875', 'text/typescript': '#7cb8ff', 'text/x-python': '#4fd8a9', 'text/x-shellscript': '#4fd8a9',
};

export function FileIcon({ entry, size = 40, className }: { entry: Pick<FsEntry, 'kind' | 'mime' | 'path'>; size?: number; className?: string }) {
  if (entry.path === TRASH) return <TrashIcon size={size} className={className} />;
  if (entry.kind === 'directory') return <FilesIcon size={size} className={className} />;
  if (isImageMime(entry.mime)) return <ViewerIcon size={size} className={className} />;
  return <DocumentIcon size={size} className={className} label={extname(entry.path).slice(1)} tint={TINTS[entry.mime] ?? '#a3adbd'} />;
}
