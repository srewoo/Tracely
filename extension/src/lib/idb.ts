/** One IndexedDB object store with keys kept outside the values. */
export interface KeyValueStore {
  readonly get: (key: string) => Promise<unknown>;
  readonly entries: () => Promise<Array<readonly [string, unknown]>>;
  readonly put: (key: string, value: unknown) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
}

function openDatabase(database: string, store: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(database, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

const done = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
});

export function idbStore(database: string, store: string): KeyValueStore {
  const run = async <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => Promise<T>): Promise<T> => {
    const db = await openDatabase(database, store);
    try {
      return await op(db.transaction(store, mode).objectStore(store));
    } finally {
      db.close();
    }
  };
  return {
    get: (key) => run<unknown>('readonly', (s) => done<unknown>(s.get(key))),
    entries: () => run('readonly', async (s) => {
      const [keys, values] = await Promise.all([done(s.getAllKeys()), done<unknown[]>(s.getAll())]);
      return keys.map((key, n) => [String(key), values[n]] as const);
    }),
    put: async (key, value) => { await run('readwrite', (s) => done(s.put(value, key))); },
    remove: async (key) => { await run('readwrite', (s) => done(s.delete(key))); },
  };
}
