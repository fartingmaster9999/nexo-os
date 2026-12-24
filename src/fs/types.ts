export type NodeKind = 'file' | 'directory';

/** A persisted filesystem node. `id` is stable across renames and moves, and `rev`
 *  increases on every change, so a future sync engine can diff without path guessing. */
export interface NodeRecord {
  id: string;
  parentId: string;
  name: string;
  kind: NodeKind;
  size: number;
  mime: string;
  createdAt: number;
  modifiedAt: number;
  rev: number;
  /** Original absolute path. Present only on items sitting directly in the trash. */
  trashedFrom?: string;
}

export interface FsEntry extends NodeRecord {
  path: string;
}

export interface FsTx {
  get(id: string): Promise<NodeRecord | undefined>;
  child(parentId: string, name: string): Promise<NodeRecord | undefined>;
  children(parentId: string): Promise<NodeRecord[]>;
  put(node: NodeRecord): Promise<void>;
  delete(id: string): Promise<void>;
  readContent(id: string): Promise<Uint8Array | undefined>;
  writeContent(id: string, bytes: Uint8Array): Promise<void>;
  deleteContent(id: string): Promise<void>;
  getUsage(): Promise<number>;
  setUsage(bytes: number): Promise<void>;
  /** Identifies one lifetime of the disk. It changes only when everything is erased. */
  getEpoch(): Promise<string>;
  setEpoch(epoch: string): Promise<void>;
  /** Drop every record, including usage and epoch. */
  clear(): Promise<void>;
}

/** Storage layer beneath the VFS. Every mutation runs in one atomic transaction. */
export interface FsDriver {
  readonly kind: string;
  readonly persistent: boolean;
  transaction<T>(mode: 'readonly' | 'readwrite', run: (tx: FsTx) => Promise<T>): Promise<T>;
}

/** One item for `VirtualFileSystem.plant`. A null `data` is a folder. */
export interface TreeEntry {
  path: string;
  data: Uint8Array | null;
}

export interface FsChange {
  /** Directories whose listing changed, plus files whose content changed. */
  paths: string[];
  origin: 'local' | 'remote';
}
