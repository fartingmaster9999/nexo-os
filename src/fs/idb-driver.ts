import { FsError } from './errors';
import type { FsDriver, FsTx, NodeRecord } from './types';

const NODES = 'nodes';
const CONTENTS = 'contents';
const META = 'meta';

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

function open(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const nodes = req.result.createObjectStore(NODES, { keyPath: 'id' });
      nodes.createIndex('parent', 'parentId');
      // Uniqueness here means two tabs can never race the same name into one folder.
      nodes.createIndex('parentName', ['parentId', 'name'], { unique: true });
      req.result.createObjectStore(CONTENTS);
      req.result.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new FsError('EIO', '', 'Storage is locked by another NexoOS tab'));
  });
}

export class IndexedDbDriver implements FsDriver {
  readonly kind = 'indexeddb';
  readonly persistent = true;
  private constructor(private readonly db: IDBDatabase) {
    // Let a newer version of NexoOS in another tab upgrade the schema.
    db.onversionchange = () => db.close();
  }

  static async open(name = 'nexo-os-fs'): Promise<IndexedDbDriver> {
    return new IndexedDbDriver(await open(name));
  }

  close(): void {
    this.db.close();
  }

  async transaction<T>(mode: 'readonly' | 'readwrite', run: (tx: FsTx) => Promise<T>): Promise<T> {
    const idb = this.db.transaction([NODES, CONTENTS, META], mode);
    const nodes = idb.objectStore(NODES);
    const contents = idb.objectStore(CONTENTS);
    const meta = idb.objectStore(META);
    const done = new Promise<void>((resolve, reject) => {
      idb.oncomplete = () => resolve();
      idb.onabort = () => reject(idb.error ?? new FsError('EIO', '', 'Transaction aborted'));
    });
    done.catch(() => undefined);

    const tx: FsTx = {
      get: (id) => request<NodeRecord | undefined>(nodes.get(id)),
      child: (parentId, name) => request<NodeRecord | undefined>(nodes.index('parentName').get([parentId, name])),
      children: (parentId) => request<NodeRecord[]>(nodes.index('parent').getAll(parentId)),
      put: async (node) => void (await request(nodes.put(node))),
      delete: async (id) => void (await request(nodes.delete(id))),
      readContent: (id) => request<Uint8Array | undefined>(contents.get(id)),
      writeContent: async (id, bytes) => void (await request(contents.put(bytes, id))),
      deleteContent: async (id) => void (await request(contents.delete(id))),
      getUsage: async () => (await request<number | undefined>(meta.get('usage'))) ?? 0,
      setUsage: async (bytes) => void (await request(meta.put(bytes, 'usage'))),
      getEpoch: async () => (await request<string | undefined>(meta.get('epoch'))) ?? '',
      setEpoch: async (epoch) => void (await request(meta.put(epoch, 'epoch'))),
      clear: async () => {
        for (const store of [nodes, contents, meta]) await request(store.clear());
      },
    };

    let result: T;
    try {
      result = await run(tx);
    } catch (error) {
      try { idb.abort(); } catch { /* already finished */ }
      throw error;
    }
    await done;
    return result;
  }
}
