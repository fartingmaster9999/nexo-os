import type { FsDriver, FsTx, NodeRecord } from './types';

/** Volatile driver: used by tests, and as a fallback when IndexedDB is unavailable. */
export class MemoryDriver implements FsDriver {
  readonly kind = 'memory';
  readonly persistent = false;
  private nodes = new Map<string, NodeRecord>();
  private contents = new Map<string, Uint8Array>();
  private usage = 0;
  private epoch = '';
  private queue: Promise<unknown> = Promise.resolve();

  transaction<T>(mode: 'readonly' | 'readwrite', run: (tx: FsTx) => Promise<T>): Promise<T> {
    const attempt = this.queue.then(() => this.execute(mode, run));
    this.queue = attempt.catch(() => undefined);
    return attempt;
  }

  private async execute<T>(mode: 'readonly' | 'readwrite', run: (tx: FsTx) => Promise<T>): Promise<T> {
    if (mode === 'readonly') return run(this.tx());
    const saved = [new Map(this.nodes), new Map(this.contents), this.usage, this.epoch] as const;
    try {
      return await run(this.tx());
    } catch (error) {
      [this.nodes, this.contents, this.usage, this.epoch] = saved;
      throw error;
    }
  }

  private tx(): FsTx {
    return {
      get: async (id) => this.nodes.get(id),
      child: async (parentId, name) => [...this.nodes.values()].find((n) => n.parentId === parentId && n.name === name),
      children: async (parentId) => [...this.nodes.values()].filter((n) => n.parentId === parentId),
      put: async (node) => void this.nodes.set(node.id, { ...node }),
      delete: async (id) => void this.nodes.delete(id),
      readContent: async (id) => this.contents.get(id),
      writeContent: async (id, bytes) => void this.contents.set(id, bytes.slice()),
      deleteContent: async (id) => void this.contents.delete(id),
      getUsage: async () => this.usage,
      setUsage: async (bytes) => void (this.usage = bytes),
      getEpoch: async () => this.epoch,
      setEpoch: async (epoch) => void (this.epoch = epoch),
      clear: async () => {
        this.nodes.clear();
        this.contents.clear();
        this.usage = 0;
        this.epoch = '';
      },
    };
  }
}
