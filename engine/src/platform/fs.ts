/**
 * The files the engine can see. The extension backs this with the browser's private file system and the
 * folders people pick; tests and evals back it with Node. Paths are absolute and use `/`.
 */
export type FileKind = 'file' | 'directory' | 'symlink';

export interface FileInfo {
  readonly kind: FileKind;
  readonly size: number;
  readonly mtimeMs: number;
}

export interface DirEntry {
  readonly name: string;
  readonly kind: FileKind;
}

export interface FileSystem {
  /** Fails with ENOENT when there is no such file. */
  readFile(path: string): Promise<Uint8Array>;
  /** Bytes from `start` up to (not including) `end`, or fewer at the end of the file. */
  readRange(path: string, start: number, end: number): Promise<Uint8Array>;
  /** Never follows a link in the last part of the path. */
  stat(path: string): Promise<FileInfo>;
  readdir(path: string): Promise<DirEntry[]>;
  /** The path with every link resolved. */
  realpath(path: string): Promise<string>;
  /** Creates parent folders. Readers see the old content or the new, never half of it. */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** Removes a file or a whole folder. No error when it doesn't exist. */
  remove(path: string): Promise<void>;
}

export class FileError extends Error {
  constructor(readonly code: 'ENOENT' | 'EACCES' | 'EROFS', path: string) {
    super(`${code}: ${path}`);
    this.name = 'FileError';
  }
}

let current: FileSystem | null = null;

export function setFileSystem(fs: FileSystem): void {
  current = fs;
}

function fs(): FileSystem {
  if (!current) throw new Error('No file system is set up.');
  return current;
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const encoder = new TextEncoder();

export const readFile = (path: string): Promise<Uint8Array> => fs().readFile(path);
export const readRange = (path: string, start: number, end: number): Promise<Uint8Array> => fs().readRange(path, start, end);
export const stat = (path: string): Promise<FileInfo> => fs().stat(path);
export const readdir = (path: string): Promise<DirEntry[]> => fs().readdir(path);
export const realpath = (path: string): Promise<string> => fs().realpath(path);
export const remove = (path: string): Promise<void> => fs().remove(path);
export const readText = async (path: string): Promise<string> => decoder.decode(await fs().readFile(path));
export const writeFile = (path: string, data: Uint8Array | string): Promise<void> => fs().writeFile(path, typeof data === 'string' ? encoder.encode(data) : data);
