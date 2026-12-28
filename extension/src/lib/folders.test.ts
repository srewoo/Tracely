// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fakeFolder } from '../engine/fake-handles';
import { folderHandle, parseFolderPath, rememberFolder } from './folders';
import type { KeyValueStore } from './idb';

function memoryStore(): KeyValueStore {
  const map = new Map<string, unknown>();
  return { get: async (k) => map.get(k), entries: async () => [...map], put: async (k, v) => { map.set(k, v); }, remove: async (k) => { map.delete(k); } };
}

describe('picked folders', () => {
  it('gives the same folder the same path every time, and another folder of that name a different one', async () => {
    const store = memoryStore();
    const shop = fakeFolder('shop').handle;
    const path = await rememberFolder(shop, store);
    expect(path).toMatch(/^\/folders\/[0-9a-f-]{36}\/shop$/);
    expect(await rememberFolder(shop, store)).toBe(path);
    expect(await rememberFolder(fakeFolder('shop').handle, store)).not.toBe(path);
    expect(await folderHandle(`${path}/src/a.ts`, store)).toBe(shop);
  });

  it('knows its own paths from others', async () => {
    expect(parseFolderPath('/folders/1/shop/src/a.ts')).toEqual({ id: '1', rest: ['src', 'a.ts'] });
    expect(parseFolderPath('/tracely/runs')).toBeNull();
    expect(await folderHandle('/folders/unknown/shop', memoryStore())).toBeNull();
  });
});
