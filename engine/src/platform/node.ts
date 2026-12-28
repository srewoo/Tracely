import { appendFileSync, mkdirSync } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setGrammarSource } from '../analysis/parser';
import { setLogSink } from '../log';
import { withCloneTrees } from '../git/clone-tree';
import { config } from './config';
import { setFileSystem, type DirEntry, type FileInfo, type FileSystem } from './fs';

/** Runs the engine in Node, for tests and evals. The extension never loads this file. */

interface Kinds { isDirectory(): boolean; isSymbolicLink(): boolean }
const kindOf = (e: Kinds): FileInfo['kind'] => (e.isSymbolicLink() ? 'symlink' : e.isDirectory() ? 'directory' : 'file');

export const nodeFileSystem: FileSystem = {
  readFile: async (path) => new Uint8Array(await readFile(path)),
  readRange: async (path, start, end) => {
    const file = await open(path, 'r');
    try {
      const out = new Uint8Array(Math.max(0, end - start));
      let filled = 0;
      while (filled < out.length) {
        const { bytesRead } = await file.read(out, filled, out.length - filled, start + filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      return out.subarray(0, filled);
    } finally {
      await file.close();
    }
  },
  stat: async (path) => {
    const s = await lstat(path);
    return { kind: kindOf(s), size: s.size, mtimeMs: s.mtimeMs };
  },
  readdir: async (path) => (await readdir(path, { withFileTypes: true })).map((e): DirEntry => ({ name: e.name, kind: kindOf(e) })),
  realpath: (path) => realpath(path),
  writeFile: async (path, data) => {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // Unique per write: two writers of the same file must not share a temp file. An existing file keeps its mode.
    const mode = await lstat(path).then((s) => s.mode & 0o777, () => 0o600);
    const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, data, { mode });
    await rename(tmp, path);
  },
  remove: (path) => rm(path, { recursive: true, force: true }),
};

export const nodeLogFile = (): string => join(config.home, 'logs', 'tracely.log');

export function setUpNode(home: string): void {
  config.home = home;
  setFileSystem(withCloneTrees(nodeFileSystem));
  setLogSink((line) => {
    mkdirSync(dirname(nodeLogFile()), { recursive: true, mode: 0o700 });
    appendFileSync(nodeLogFile(), `${line}\n`, { mode: 0o600 });
  });
  const wasm = join(dirname(createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/package.json')), 'wasm');
  setGrammarSource((file) => join(wasm, file));
}
