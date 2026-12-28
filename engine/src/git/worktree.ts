import { isNotFound } from '../fsutil';
import { readFile, readText, readdir, stat, type DirEntry, type FileInfo } from '../platform/fs';
import { join } from '../platform/path';
import { isIgnored, parseIgnore, type IgnoreFile } from './ignore';
import { parseIndex, type IndexEntry } from './index-file';
import { MODE_LINK, MODE_SUBMODULE, MODE_TREE, blobId } from './objects';
import { isManagedClone, openRepo, readGitFile, readGitText, readHead, type Repo } from './repo';
import { listTree, type TreeFile } from './tree';

/** Runs `work` over `items`, a few at a time, keeping their order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let n = next++; n < items.length; n = next++) out[n] = await work(items[n] as T);
  }));
  return out;
}

const PARALLEL = 32;

async function trackedEntries(repo: Repo): Promise<IndexEntry[]> {
  const fromTree = (f: TreeFile, skipWorktree: boolean): IndexEntry => ({ ...f, size: 0, mtimeMs: 0, stage: 0, skipWorktree });
  if (isManagedClone(repo.path)) return (await listTree(repo, (await repo.store.commit((await readHead(repo)).sha)).tree)).map((f) => fromTree(f, false));
  let raw: Uint8Array;
  try {
    raw = await readGitFile(repo, 'index');
  } catch (err) {
    if (isNotFound(err)) return []; // nothing was ever added
    throw err;
  }
  const out: IndexEntry[] = [];
  for (const e of parseIndex(raw)) {
    // A sparse index keeps a folder that isn't checked out as one entry.
    if (e.mode === MODE_TREE) out.push(...(await listTree(repo, e.id, e.path)).map((f) => fromTree(f, true)));
    else out.push(e);
  }
  return out;
}

async function untrackedFiles(repo: Repo, tracked: readonly IndexEntry[]): Promise<string[]> {
  const known = new Set(tracked.map((e) => e.path));
  const ignoreCase = repo.config.get('core.ignorecase') === 'true';
  const out: string[] = [];
  const walk = async (dir: string, entries: readonly DirEntry[], inherited: readonly IgnoreFile[]): Promise<void> => {
    let rules = inherited;
    if (entries.some((e) => e.name === '.gitignore' && e.kind === 'file')) {
      rules = [...inherited, parseIgnore(dir, await readText(join(repo.path, dir, '.gitignore')), ignoreCase)];
    }
    for (const e of entries) {
      const path = dir + e.name;
      if (e.kind !== 'directory') {
        if (!known.has(path) && !isIgnored(rules, path, false)) out.push(path);
        continue;
      }
      if (e.name === '.git' || known.has(path) || isIgnored(rules, path, true)) continue;
      const inside = await readdir(join(repo.path, path));
      // A repository inside this one is not part of it.
      if (!inside.some((x) => x.name === '.git')) await walk(`${path}/`, inside, rules);
    }
  };
  const exclude = await readGitText(repo, 'info/exclude');
  await walk('', await readdir(repo.path), exclude ? [parseIgnore('', exclude, ignoreCase)] : []);
  return out.sort();
}

interface Snapshot { readonly id: number; entries?: Promise<IndexEntry[]>; untracked?: Promise<string[]> }
const frozen = new Map<string, Snapshot>();
let snapshots = 0;

/**
 * While an analysis runs, the list of files is read once and kept, so every step sees the same files and
 * a large folder isn't walked for each search. Call the result to let go.
 */
export function freezeFiles(repoPath: string): () => void {
  frozen.set(repoPath, { id: ++snapshots });
  return () => { frozen.delete(repoPath); };
}

export async function withFrozenFiles<T>(repoPath: string, work: () => Promise<T>): Promise<T> {
  const release = freezeFiles(repoPath);
  try {
    return await work();
  } finally {
    release();
  }
}

/** Which freeze is in force, so other caches can tell what they read during it. */
export const frozenId = (repoPath: string): number | undefined => frozen.get(repoPath)?.id;

async function entriesOf(repo: Repo): Promise<IndexEntry[]> {
  const keep = frozen.get(repo.path);
  return keep ? (keep.entries ??= trackedEntries(repo)) : trackedEntries(repo);
}

async function untrackedOf(repo: Repo): Promise<string[]> {
  if (isManagedClone(repo.path)) return [];
  const read = async (): Promise<string[]> => untrackedFiles(repo, await entriesOf(repo));
  const keep = frozen.get(repo.path);
  return keep ? (keep.untracked ??= read()) : read();
}

/** Tracked files, each once, in Git's order. */
export async function trackedFiles(repoPath: string): Promise<string[]> {
  return [...new Set((await entriesOf(await openRepo(repoPath))).filter((e) => e.mode !== MODE_SUBMODULE).map((e) => e.path))];
}

/** New files that no `.gitignore` covers. */
export const newFiles = async (repoPath: string): Promise<string[]> => untrackedOf(await openRepo(repoPath));

/** New files, then tracked ones: the order `git ls-files --others --cached` uses. */
export const allFiles = async (repoPath: string): Promise<string[]> => [...(await newFiles(repoPath)), ...(await trackedFiles(repoPath))];

const links = new Map<string, { readonly key: string; readonly paths: ReadonlySet<string> }>();

/** Whether Git records this path, or a folder on the way to it, as a link. The browser can't tell links from files. */
export async function isTrackedLink(repoPath: string, file: string): Promise<boolean> {
  if (isManagedClone(repoPath)) return false; // the clone's file view already reports links
  const index = await stat(join(repoPath, '.git', 'index')).catch(() => null);
  if (!index) return false;
  const key = `${index.mtimeMs}:${index.size}`;
  let known = links.get(repoPath);
  if (known?.key !== key) {
    known = { key, paths: new Set((await entriesOf(await openRepo(repoPath))).filter((e) => e.mode === MODE_LINK).map((e) => e.path)) };
    links.set(repoPath, known);
  }
  if (known.paths.size === 0) return false;
  const parts = file.split('/');
  return parts.some((_, n) => known.paths.has(parts.slice(0, n + 1).join('/')));
}

const text = new TextDecoder();
const LFS = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n[\s\S]*^size (\d+)$/m;

/** The content without the carriage returns Git adds when it checks files out on Windows. */
export function withoutCarriageReturns(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  let length = 0;
  for (let i = 0; i < data.length; i++) if (data[i] !== 13 || data[i + 1] !== 10) out[length++] = data[i] ?? 0;
  return out.subarray(0, length);
}

/** The id Git would give this content, preferring `expected` when only line endings differ. */
export function contentId(data: Uint8Array, expected: string | null): string {
  const id = blobId(data);
  if (id === expected || expected === null || !data.includes(13)) return id;
  return blobId(withoutCarriageReturns(data)) === expected ? expected : id;
}

export interface FileState {
  readonly path: string;
  readonly head: string | null;
  readonly index: string | null;
  /** The content on disk; null when the file is gone. */
  readonly now: string | null;
}

async function idOnDisk(repo: Repo, e: IndexEntry, indexTime: number): Promise<string | null> {
  if (e.skipWorktree || e.mode === MODE_LINK) return e.id;
  const full = join(repo.path, e.path);
  let info: FileInfo;
  try {
    info = await stat(full);
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  if (info.kind !== 'file') return info.kind === 'symlink' ? e.id : null;
  // Git's own shortcut: same size and time means unchanged, unless it was written in the index's last moment.
  const sameTime = Math.abs(Math.floor(info.mtimeMs) - Math.floor(e.mtimeMs)) <= 1;
  if (sameTime && info.size === e.size && e.size > 0 && Math.floor(e.mtimeMs / 1000) < Math.floor(indexTime / 1000)) return e.id;
  const id = contentId(await readFile(full), e.id);
  return id !== e.id && (await isLfsFile(repo, e.id, info.size)) ? e.id : id;
}

/** Git LFS keeps a small pointer in Git and the real file in the folder; the same size is taken as the same file. */
async function isLfsFile(repo: Repo, id: string, size: number): Promise<boolean> {
  const blob = await repo.store.blob(id).catch(() => null);
  return blob !== null && blob.length < 1024 && Number(LFS.exec(text.decode(blob))?.[1] ?? -1) === size;
}

/** Tracked files whose content on disk or in the index differs from the last commit. */
export async function changedFiles(repoPath: string, only?: string): Promise<FileState[]> {
  const repo = await openRepo(repoPath);
  if (isManagedClone(repoPath)) return [];
  const wanted = (path: string): boolean => only === undefined || path === only;
  const head = new Map((await listTree(repo, (await repo.store.commit((await readHead(repo)).sha)).tree)).filter((f) => wanted(f.path) && f.mode !== MODE_SUBMODULE).map((f) => [f.path, f.id]));
  const indexTime = await stat(join(repo.gitDir, 'index')).then((s) => s.mtimeMs, () => 0);
  const entries = (await entriesOf(repo)).filter((e) => wanted(e.path) && e.mode !== MODE_SUBMODULE);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const states = await mapLimit([...byPath.values()], PARALLEL, async (e): Promise<FileState> => ({
    path: e.path, head: head.get(e.path) ?? null, index: e.stage === 0 ? e.id : null, now: await idOnDisk(repo, e, indexTime),
  }));
  for (const [path, id] of head) if (!byPath.has(path)) states.push({ path, head: id, index: null, now: null });
  return states.filter((s) => s.head !== s.index || s.index !== s.now).sort((a, b) => (a.path < b.path ? -1 : 1));
}
