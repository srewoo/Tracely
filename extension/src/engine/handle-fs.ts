import { TracelyError } from '@tracely/shared';
import { FileError, type DirEntry, type FileInfo, type FileSystem } from '@tracely/engine/platform/fs';
import { folderHandle, parseFolderPath } from '../lib/folders';
import { PathLock } from './path-lock';

/** Where a path starts: the folder handle that holds it, and the names below that. */
interface Place {
  readonly root: () => Promise<FileSystemDirectoryHandle>;
  /** Paths with the same key share a root. */
  readonly key: string;
  readonly names: readonly string[];
}

export interface Roots {
  /** The browser's private storage for this extension. */
  readonly own: () => Promise<FileSystemDirectoryHandle>;
  /** A folder the user picked, by its Tracely path. Null when it isn't known any more. */
  readonly picked: (path: string) => Promise<FileSystemDirectoryHandle | null>;
}

const browserRoots: Roots = { own: () => navigator.storage.getDirectory(), picked: folderHandle };

const nameOf = (err: unknown): string => (err instanceof DOMException || err instanceof Error ? err.name : '');

/** Browser errors in the terms the engine knows. */
function translate(err: unknown, path: string): unknown {
  switch (nameOf(err)) {
    case 'NotFoundError':
    case 'TypeMismatchError':
    case 'TypeError': // a name this platform can't have, so there is no such file
      return new FileError('ENOENT', path);
    case 'NotAllowedError':
    case 'SecurityError':
      return parseFolderPath(path) ? new TracelyError('FOLDER_ACCESS') : new FileError('EACCES', path);
    case 'NoModificationAllowedError':
      return new FileError('EACCES', path);
    case 'QuotaExceededError':
      return new TracelyError('DISK');
    default:
      return err;
  }
}

/** Folder handles kept open; past this many they are looked up again. */
const MAX_FOLDERS = 20_000;

class Folders {
  private readonly known = new Map<string, Promise<FileSystemDirectoryHandle>>();
  constructor(private readonly roots: Roots) {}

  place(path: string): Place {
    const at = parseFolderPath(path);
    if (!at) return { root: this.roots.own, key: '/', names: path.split('/').filter(Boolean) };
    const root = async (): Promise<FileSystemDirectoryHandle> => {
      const handle = await this.roots.picked(path);
      if (!handle) throw new FileError('ENOENT', path);
      return handle;
    };
    return { root, key: at.id, names: at.rest };
  }

  /** The folder at the first `depth` names of a place. */
  async open(place: Place, depth: number, create = false): Promise<FileSystemDirectoryHandle> {
    const key = [place.key, ...place.names.slice(0, depth)].join('/');
    const cached = this.known.get(key);
    if (cached) return cached;
    const name = place.names[depth - 1];
    const opened = depth === 0 || name === undefined ? place.root() : this.open(place, depth - 1, create).then((parent) => parent.getDirectoryHandle(name, { create }));
    if (this.known.size >= MAX_FOLDERS) this.known.clear();
    this.known.set(key, opened);
    // Only what exists is worth remembering.
    opened.catch(() => { if (this.known.get(key) === opened) this.known.delete(key); });
    return opened;
  }

  async file(path: string): Promise<File> {
    const place = this.place(path);
    const name = place.names.at(-1);
    if (name === undefined) throw new FileError('ENOENT', path);
    return (await (await this.open(place, place.names.length - 1)).getFileHandle(name)).getFile();
  }

  forget(place: Place): void {
    const key = [place.key, ...place.names].join('/');
    for (const k of this.known.keys()) if (k === key || k.startsWith(`${key}/`)) this.known.delete(k);
  }
}

/** The engine's files: the browser's private storage, plus the folders the user picked. */
export function handleFileSystem(roots: Roots = browserRoots): FileSystem {
  const folders = new Folders(roots);
  const lock = new PathLock();

  /** Runs a read, once more if the file changed under it or a remembered folder was replaced. */
  const attempt = async <T>(path: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      if (nameOf(err) !== 'NotReadableError' && nameOf(err) !== 'InvalidStateError') throw translate(err, path);
      folders.forget(folders.place(path));
      return work().catch((again: unknown) => { throw translate(again, path); });
    }
  };

  const reading = <T>(path: string, work: () => Promise<T>): Promise<T> => lock.read(path, () => attempt(path, work));
  const writing = <T>(path: string, work: () => Promise<T>): Promise<T> => lock.write(path, () => attempt(path, work));

  const isFolder = async (path: string): Promise<boolean> => {
    const place = folders.place(path);
    return folders.open(place, place.names.length).then(() => true, (err: unknown) => {
      if (nameOf(err) === 'TypeMismatchError' || nameOf(err) === 'NotFoundError') return false;
      throw err;
    });
  };

  const stat = async (path: string): Promise<FileInfo> => {
    const folder: FileInfo = { kind: 'directory', size: 0, mtimeMs: 0 };
    if (folders.place(path).names.length === 0) return (await isFolder(path), folder);
    try {
      const file = await folders.file(path);
      return { kind: 'file', size: file.size, mtimeMs: file.lastModified };
    } catch (err) {
      if (nameOf(err) === 'TypeMismatchError' && (await isFolder(path))) return folder;
      throw err;
    }
  };

  return {
    readFile: (path) => reading(path, async () => new Uint8Array(await (await folders.file(path)).arrayBuffer())),
    readRange: (path, start, end) => reading(path, async () => new Uint8Array(await (await folders.file(path)).slice(start, end).arrayBuffer())),
    stat: (path) => reading(path, () => stat(path)),
    readdir: (path) => reading(path, async () => {
      const place = folders.place(path);
      const out: DirEntry[] = [];
      for await (const [name, handle] of (await folders.open(place, place.names.length)).entries()) out.push({ name, kind: handle.kind });
      return out;
    }),
    // Chrome doesn't show links at all, so a path is always its own real path.
    realpath: (path) => reading(path, async () => (await stat(path), path)),
    writeFile: (path, data) => writing(path, async () => {
      const place = folders.place(path);
      const name = place.names.at(-1);
      if (name === undefined) throw new FileError('EACCES', path);
      const parent = await folders.open(place, place.names.length - 1, true);
      // Written beside the file and swapped in on close; the lock keeps readers away until that is done.
      const out = await (await parent.getFileHandle(name, { create: true })).createWritable();
      try {
        await out.write(data);
      } catch (err) {
        await out.abort().catch(() => undefined);
        throw err;
      }
      await out.close();
    }),
    remove: (path) => writing(path, async () => {
      const place = folders.place(path);
      const name = place.names.at(-1);
      if (name === undefined) throw new FileError('EACCES', path);
      folders.forget(place);
      try {
        await (await folders.open(place, place.names.length - 1)).removeEntry(name, { recursive: true });
      } catch (err) {
        if (nameOf(err) !== 'NotFoundError') throw err;
      }
    }),
  };
}
