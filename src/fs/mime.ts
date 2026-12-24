import { extname } from './path';

const TYPES: Record<string, string> = {
  '.txt': 'text/plain', '.log': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/typescript',
  '.tsx': 'text/typescript', '.jsx': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.htm': 'text/html',
  '.xml': 'application/xml', '.yml': 'text/yaml', '.yaml': 'text/yaml', '.toml': 'text/toml', '.sh': 'text/x-shellscript',
  '.py': 'text/x-python', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4',
};

export const mimeFor = (path: string): string => TYPES[extname(path)] ?? (extname(path) ? 'application/octet-stream' : 'text/plain');

export const isTextMime = (mime: string): boolean =>
  mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'image/svg+xml';
export const isImageMime = (mime: string): boolean => mime.startsWith('image/');

const LABELS: Record<string, string> = {
  'text/plain': 'Plain text', 'text/markdown': 'Markdown', 'application/json': 'JSON', 'text/html': 'HTML document',
  'text/css': 'Stylesheet', 'text/javascript': 'JavaScript', 'text/typescript': 'TypeScript', 'application/octet-stream': 'Binary file',
};
export function describeType(entry: { kind: string; mime: string }): string {
  if (entry.kind === 'directory') return 'Folder';
  const known = LABELS[entry.mime];
  if (known) return known;
  const [family, sub = ''] = entry.mime.split('/');
  if (family === 'image') return `${sub.replace('+xml', '').replace('x-', '').toUpperCase()} image`;
  return entry.mime;
}
