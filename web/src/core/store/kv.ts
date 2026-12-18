// Storage. The database is a handful of named stores holding JSON values by key. Three back ends
// implement the same small interface:
//
//   MemoryKV   tests and private windows
//   IdbKV      IndexedDB in the browser (the online version; data stays in the browser profile)
//   HttpKV     the desktop program, which keeps the stores in one database file on disk
//
// Keeping the interface this small is what lets the same application run online and as an exe.

export const STORES = ['meta', 'sources', 'files', 'texts', 'thumbs', 'items', 'parts', 'lessons', 'activity', 'handles'] as const;
export type StoreName = typeof STORES[number];

export interface KV {
  readonly kind: 'memory' | 'indexeddb' | 'desktop';
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  keys(store: StoreName): Promise<string[]>;
  putMany(store: StoreName, entries: [string, unknown][]): Promise<void>;
  delMany(store: StoreName, keys: string[]): Promise<void>;
  clear(store: StoreName): Promise<void>;
}

export class MemoryKV implements KV {
  readonly kind = 'memory' as const;
  private s = new Map<string, Map<string, unknown>>();
  private st(name: string) { let m = this.s.get(name); if (!m) { m = new Map(); this.s.set(name, m); } return m; }
  async get<T>(store: StoreName, key: string) { return this.st(store).get(key) as T | undefined; }
  async getAll<T>(store: StoreName) { return [...this.st(store).values()] as T[]; }
  async keys(store: StoreName) { return [...this.st(store).keys()]; }
  async putMany(store: StoreName, entries: [string, unknown][]) { const m = this.st(store); for (const [k, v] of entries) m.set(k, v); }
  async delMany(store: StoreName, keys: string[]) { const m = this.st(store); for (const k of keys) m.delete(k); }
  async clear(store: StoreName) { this.st(store).clear(); }
}

export class IdbKV implements KV {
  readonly kind = 'indexeddb' as const;
  private db: Promise<IDBDatabase>;
  constructor(name = 'toolroom-plm') {
    this.db = new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('The browser database could not be opened.'));
      req.onblocked = () => reject(new Error('The database is open in another tab with an older version.'));
    });
  }
  private async tx<T>(store: StoreName, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const db = await this.db;
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const r = run(t.objectStore(store));
      let result: T;
      if (r) r.onsuccess = () => { result = r.result; };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('The browser refused to store the data (storage may be full).'));
    });
  }
  get<T>(store: StoreName, key: string) { return this.tx<T | undefined>(store, 'readonly', s => s.get(key)); }
  getAll<T>(store: StoreName) { return this.tx<T[]>(store, 'readonly', s => s.getAll()); }
  async keys(store: StoreName) { return (await this.tx<IDBValidKey[]>(store, 'readonly', s => s.getAllKeys())).map(String); }
  async putMany(store: StoreName, entries: [string, unknown][]) {
    for (let i = 0; i < entries.length; i += 2000) {
      const part = entries.slice(i, i + 2000);
      await this.tx<void>(store, 'readwrite', s => { for (const [k, v] of part) s.put(v, k); });
    }
  }
  async delMany(store: StoreName, keys: string[]) {
    for (let i = 0; i < keys.length; i += 2000) {
      const part = keys.slice(i, i + 2000);
      await this.tx<void>(store, 'readwrite', s => { for (const k of part) s.delete(k); });
    }
  }
  async clear(store: StoreName) { await this.tx<void>(store, 'readwrite', s => { s.clear(); }); }
}

export class HttpKV implements KV {
  readonly kind = 'desktop' as const;
  constructor(private api = '') {}
  private async call(path: string, init?: RequestInit) {
    const res = await fetch(this.api + '/api/kv/' + path, init);
    if (!res.ok) throw new Error('The desktop database answered ' + res.status + ': ' + (await res.text()).slice(0, 200));
    return res;
  }
  async get<T>(store: StoreName, key: string) {
    const res = await fetch(this.api + '/api/kv/' + store + '?key=' + encodeURIComponent(key));
    if (res.status === 404 || res.status === 204) return undefined;
    if (!res.ok) throw new Error('The desktop database answered ' + res.status);
    return (await res.json()) as T;
  }
  async getAll<T>(store: StoreName) { return (await (await this.call(store)).json()) as T[]; }
  async keys(store: StoreName) { return (await (await this.call(store + '?keys=1')).json()) as string[]; }
  async putMany(store: StoreName, entries: [string, unknown][]) {
    // requests are cut by size as well as by count: text excerpts and thumbnails are bulky
    let batch: string[] = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      await this.call(store, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"put":[' + batch.join(',') + ']}' });
      batch = []; size = 0;
    };
    for (const e of entries) {
      const j = JSON.stringify(e);
      batch.push(j); size += j.length;
      if (batch.length >= 2000 || size > 4_000_000) await flush();
    }
    await flush();
  }
  async delMany(store: StoreName, keys: string[]) {
    if (keys.length) await this.call(store, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ del: keys }) });
  }
  async clear(store: StoreName) { await this.call(store, { method: 'DELETE' }); }
}
