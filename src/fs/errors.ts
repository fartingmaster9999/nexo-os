export type FsErrorCode =
  | 'ENOENT' | 'EEXIST' | 'ENOTDIR' | 'EISDIR' | 'ENOTEMPTY'
  | 'EINVAL' | 'ENOSPC' | 'EACCES' | 'ENAMETOOLONG' | 'EFBIG' | 'ESTALE' | 'EIO';

const MESSAGES: Record<FsErrorCode, string> = {
  ENOENT: 'No such file or directory',
  EEXIST: 'File exists',
  ENOTDIR: 'Not a directory',
  EISDIR: 'Is a directory',
  ENOTEMPTY: 'Directory not empty',
  EINVAL: 'Invalid argument',
  ENOSPC: 'No space left on device',
  EACCES: 'Permission denied',
  ENAMETOOLONG: 'File name too long',
  EFBIG: 'File too large',
  ESTALE: 'NexoOS was erased in another tab',
  EIO: 'Input/output error',
};

export class FsError extends Error {
  readonly code: FsErrorCode;
  readonly path: string;
  readonly reason: string;
  constructor(code: FsErrorCode, path: string, reason = MESSAGES[code]) {
    super(path ? `${path}: ${reason}` : reason);
    this.name = 'FsError';
    this.code = code;
    this.path = path;
    this.reason = reason;
  }
}

/** Turn anything thrown by a storage engine into an FsError. */
export function toFsError(error: unknown, path = ''): FsError {
  if (error instanceof FsError) return error;
  const name = (error as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') return new FsError('ENOSPC', path, 'The browser has no storage left for NexoOS');
  if (name === 'VersionError') return new FsError('EIO', path, 'NexoOS was updated in another tab. Reload this page to go on');
  if (name === 'ConstraintError') return new FsError('EEXIST', path);
  return new FsError('EIO', path, error instanceof Error ? error.message : undefined);
}

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
