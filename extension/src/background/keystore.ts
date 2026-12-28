import { idbStore } from '../lib/idb';

/** Where the vault's CryptoKey lives. IndexedDB can hold a non-extractable key; chrome.storage cannot. */
export interface KeyStore {
  load(): Promise<CryptoKey | null>;
  save(key: CryptoKey): Promise<void>;
  clear(): Promise<void>;
}

const ID = 'vault';

export function indexedDbKeyStore(): KeyStore {
  const store = idbStore('tracely', 'keys');
  return {
    load: async () => {
      const value = await store.get(ID);
      return value instanceof CryptoKey ? value : null;
    },
    save: (key) => store.put(ID, key),
    clear: () => store.remove(ID),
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
