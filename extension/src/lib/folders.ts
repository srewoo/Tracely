import { idbStore, type KeyValueStore } from './idb';

/**
 * Folders the user picked. Chrome gives a page a handle, never the real path, so each folder gets a path of
 * Tracely's own: /folders/<id>/<folder name>. The panel adds folders; the engine's worker reads them.
 */
const ROOT = '/folders/';

export const folderStore = (): KeyValueStore => idbStore('tracely-folders', 'handles');

const isFolder = (value: unknown): value is FileSystemDirectoryHandle =>
  typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'directory';

/** Splits a folder path into the picked folder's id and what comes after its name. Null for any other path. */
export function parseFolderPath(path: string): { readonly id: string; readonly rest: readonly string[] } | null {
  if (!path.startsWith(ROOT)) return null;
  const [id = '', name = '', ...rest] = path.slice(ROOT.length).split('/');
  return id && name ? { id, rest: rest.filter(Boolean) } : null;
}

/** Remembers a picked folder. Picking the same folder again gives the same path, and so the same history. */
export async function rememberFolder(handle: FileSystemDirectoryHandle, store = folderStore()): Promise<string> {
  for (const [id, known] of await store.entries()) {
    if (!isFolder(known) || !(await known.isSameEntry(handle))) continue;
    await store.put(id, handle);
    return `${ROOT}${id}/${handle.name}`;
  }
  const id = crypto.randomUUID();
  await store.put(id, handle);
  return `${ROOT}${id}/${handle.name}`;
}

export async function folderHandle(path: string, store = folderStore()): Promise<FileSystemDirectoryHandle | null> {
  const at = parseFolderPath(path);
  const handle = at ? await store.get(at.id) : null;
  return isFolder(handle) ? handle : null;
}
