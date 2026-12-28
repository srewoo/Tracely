/** For tests: folder handles that behave like Chrome's, held in memory. */
type Node = Uint8Array | Map<string, Node>;

const fail = (name: string): never => { throw new DOMException(name, name); };
const bytesOf = (data: unknown): Uint8Array => (data instanceof Uint8Array ? data.slice() : new TextEncoder().encode(String(data)));

export interface FakeFolder {
  readonly handle: FileSystemDirectoryHandle;
  /** While set, every call fails with this error name. */
  broken: string | null;
}

export function fakeFolder(name: string, files: Readonly<Record<string, string>> = {}): FakeFolder {
  const root = new Map<string, Node>();
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/');
    const file = parts.pop() ?? '';
    let at = root;
    for (const part of parts) {
      const next = at.get(part) ?? new Map<string, Node>();
      at.set(part, next);
      at = next as Map<string, Node>;
    }
    at.set(file, bytesOf(text));
  }
  const state: { handle: FileSystemDirectoryHandle; broken: string | null } = { handle: null as unknown as FileSystemDirectoryHandle, broken: null };
  const check = (): void => { if (state.broken) fail(state.broken); };

  const fileHandle = (parent: Map<string, Node>, file: string) => ({
    kind: 'file',
    name: file,
    getFile: async () => {
      check();
      const data = parent.get(file);
      if (!(data instanceof Uint8Array)) return fail('NotFoundError');
      const part = (from: number, to: number) => ({ arrayBuffer: async () => data.slice(from, to).buffer });
      return { size: data.length, lastModified: 5, arrayBuffer: part(0, data.length).arrayBuffer, slice: part };
    },
    createWritable: async () => {
      check();
      let next = new Uint8Array();
      return { write: async (d: unknown) => { check(); next = bytesOf(d); }, close: async () => {
        // As in Chrome, the file is gone for a moment while the new one takes its place.
        parent.delete(file);
        await new Promise((done) => { setTimeout(done, 1); });
        parent.set(file, next);
      }, abort: async () => undefined };
    },
  });
  const folderHandle = (map: Map<string, Node>, folder: string): unknown => {
    const child = (n: string, wantFolder: boolean, create = false): unknown => {
      check();
      if (n === '' || n === '..') throw new TypeError('Name is not allowed.');
      if (!map.has(n)) {
        if (!create) fail('NotFoundError');
        map.set(n, wantFolder ? new Map<string, Node>() : new Uint8Array());
      }
      const found = map.get(n);
      if (found instanceof Map !== wantFolder) fail('TypeMismatchError');
      return found instanceof Map ? folderHandle(found, n) : fileHandle(map, n);
    };
    return {
      kind: 'directory',
      name: folder,
      map,
      isSameEntry: async (other: { map?: unknown }) => other.map === map,
      getDirectoryHandle: async (n: string, o?: { create?: boolean }) => child(n, true, o?.create),
      getFileHandle: async (n: string, o?: { create?: boolean }) => child(n, false, o?.create),
      removeEntry: async (n: string) => { check(); if (!map.delete(n)) fail('NotFoundError'); },
      entries: async function* () { check(); for (const [n, v] of map) yield [n, { kind: v instanceof Map ? 'directory' : 'file' }]; },
    };
  };
  state.handle = folderHandle(root, name) as FileSystemDirectoryHandle;
  return state;
}
