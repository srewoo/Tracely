/** Where the vault's CryptoKey lives. IndexedDB can hold a non-extractable key; chrome.storage cannot. */
export interface KeyStore {
  load(): Promise<CryptoKey | null>;
  save(key: CryptoKey): Promise<void>;
  clear(): Promise<void>;
}

const DB = 'tracely';
const STORE = 'keys';
const ID = 'vault';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

async function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = op(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
  } finally {
    db.close();
  }
}

export function indexedDbKeyStore(): KeyStore {
  return {
    load: async () => {
      const value: unknown = await run('readonly', (s) => s.get(ID));
      return value instanceof CryptoKey ? value : null;
    },
    save: async (key) => { await run('readwrite', (s) => s.put(key, ID)); },
    clear: async () => { await run('readwrite', (s) => s.delete(ID)); },
  };
}

/** For tests. */
export function memoryKeyStore(): KeyStore {
  let key: CryptoKey | null = null;
  return {
    load: async () => key,
    save: async (k) => { key = k; },
    clear: async () => { key = null; },
  };
}
