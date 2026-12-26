import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, readdirSync, readlinkSync, renameSync, type Dirent, type Stats } from 'node:fs';
import { join } from 'node:path';

/*
 * Git settings below the checkout's own .git. The sandbox can't stop a folder that holds them from being
 * moved out, edited, and moved back, or (on Linux) new ones from being created, so their content is
 * compared after a run. Symlinks are never followed.
 */
export interface GitState {
  /** .git entries, by path, with a digest of everything in them that can make git run a program. */
  readonly entries: Map<string, string>;
  /** HEAD files of folders laid out like a bare repository, with the same digest. */
  readonly bare: Map<string, string>;
  /** Folders that can't be fully read, with their identity and mode. */
  readonly unreadable: Map<string, string>;
}

// Files git runs programs from, or that say where those are. `info` and `hooks` are whole folders.
const FILES = ['config', 'config.worktree', 'commondir'];
const FOLDERS = ['hooks', 'info'];
// Rewritten by ordinary repacking, and never run.
const HOUSEKEEPING = new Set(['refs', 'packs', 'grafts']);
const MAX_HASHED = 1_000_000;

const info = (path: string): Stats | null => {
  try { return lstatSync(path); } catch { return null; }
};

function digestOf(path: string): string {
  const stat = info(path);
  if (!stat) return '-';
  if (stat.isSymbolicLink()) return `l:${readlinkSync(path)}`;
  if (!stat.isFile()) return `o:${stat.mode}`;
  if (stat.size > MAX_HASHED) return `big:${stat.size}:${stat.ctimeMs}`;
  try {
    return `${stat.mode}:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
  } catch {
    return `unreadable:${stat.ctimeMs}`;
  }
}

function folderDigest(dir: string): string {
  if (!info(dir)?.isDirectory()) return digestOf(dir);
  let names: string[];
  try { names = readdirSync(dir).sort(); } catch { return 'unreadable'; }
  return names.filter((n) => !HOUSEKEEPING.has(n)).map((n) => `${n}=${digestOf(join(dir, n))}`).join(',');
}

/** The settings of one git directory, including those of submodules kept inside it. */
function gitDirDigest(dir: string, depth = 0): string {
  const own = [...FILES.map((f) => digestOf(join(dir, f))), ...FOLDERS.map((f) => folderDigest(join(dir, f)))];
  let modules: Dirent[] = [];
  try { modules = depth < 8 ? readdirSync(join(dir, 'modules'), { withFileTypes: true }) : []; } catch { /* none */ }
  const inner = modules.filter((m) => m.isDirectory()).map((m) => `${m.name}:${gitDirDigest(join(dir, 'modules', m.name), depth + 1)}`);
  return [...own, ...inner.sort()].join('|');
}

const entryDigest = (path: string): string => (info(path)?.isDirectory() ? `dir|${gitDirDigest(path)}` : digestOf(path));

/** HEAD with objects and refs, or HEAD with commondir: git treats such a folder as a repository. */
function isBare(entries: readonly Dirent[]): boolean {
  const names = new Set(entries.map((e) => e.name.toLowerCase()));
  return names.has('head') && ((names.has('objects') && names.has('refs')) || names.has('commondir'));
}

/**
 * Lists a folder. One that can't be listed or entered is recorded, then opened to its owner (us) where
 * possible, so that nothing hides behind a permission bit.
 */
function list(dir: string, unreadable: Map<string, string>): Dirent[] {
  const stat = info(dir);
  if (!stat) return [];
  // Not the change time: opening the folder to read it changes that. Its contents are compared anyway.
  const mark = (): void => { unreadable.set(dir, `${stat.ino}:${stat.mode}`); };
  const closed = process.platform !== 'win32' && (stat.mode & 0o500) !== 0o500;
  if (closed) {
    mark();
    try { chmodSync(dir, stat.mode | 0o700); } catch { return []; }
  }
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    mark();
    return [];
  } finally {
    // Put back what was there; the recorded value above is what gets compared.
    if (closed) queueRestore(dir, stat.mode);
  }
}

// Modes are restored only after the walk, which still needs to enter these folders.
let restores: Array<[string, number]> = [];
const queueRestore = (dir: string, mode: number): void => { restores.push([dir, mode]); };
function restoreModes(): void {
  for (const [dir, mode] of restores.reverse()) {
    try { chmodSync(dir, mode); } catch { /* gone or not ours */ }
  }
  restores = [];
}

export function scanGit(root: string): GitState {
  const state: GitState = { entries: new Map(), bare: new Map(), unreadable: new Map() };
  const stack = [root];
  try {
    for (let dir = stack.pop(); dir !== undefined; dir = stack.pop()) {
      const entries = list(dir, state.unreadable);
      if (dir !== root && isBare(entries)) state.bare.set(join(dir, entries.find((e) => e.name.toLowerCase() === 'head')?.name ?? 'HEAD'), gitDirDigest(dir));
      for (const entry of entries) {
        const path = join(dir, entry.name);
        if (entry.name.toLowerCase() === '.git') {
          if (dir !== root) state.entries.set(path, entryDigest(path));
        } else if (entry.isDirectory()) stack.push(path);
      }
    }
  } finally {
    restoreModes();
  }
  return state;
}

export const nestedGitEntries = (root: string): string[] => [...scanGit(root).entries.keys()];

export const BLOCKED_SUFFIX = '.blocked-by-tracely';

export interface GitCheck {
  /** New or changed git settings that were renamed so nothing reads them. */
  readonly renamed: readonly string[];
  /** What could not be made safe: the run must not be reported as a normal result. */
  readonly problems: readonly string[];
}

/** Renames to a fresh name, so nothing planted in advance can block it or be overwritten. */
function quarantine(path: string): string | null {
  const target = `${path}${BLOCKED_SUFFIX}-${randomBytes(6).toString('hex')}`;
  const parent = join(path, '..');
  const mode = info(parent)?.mode;
  try {
    if (mode !== undefined && process.platform !== 'win32') chmodSync(parent, mode | 0o700);
    if (info(target)) return null;
    renameSync(path, target);
    return target;
  } catch {
    return null;
  } finally {
    if (mode !== undefined && process.platform !== 'win32') {
      try { chmodSync(parent, mode); } catch { /* not ours */ }
    }
  }
}

const changed = (before: Map<string, string>, after: Map<string, string>): string[] =>
  [...after].filter(([path, digest]) => before.get(path) !== digest).map(([path]) => path);

/** Remembers the state; the returned function compares, renames what is new or changed, and reports. */
export function watchNestedGit(root: string): () => GitCheck {
  const before = scanGit(root);
  return () => {
    const after = scanGit(root);
    const renamed: string[] = [];
    const problems = changed(before.unreadable, after.unreadable).map((p) => `${p} was made unreadable; check what is inside it`);
    // A bare layout is disarmed by renaming its HEAD, which leaves the rest of the folder as it was.
    for (const path of [...changed(before.entries, after.entries), ...changed(before.bare, after.bare)]) {
      const to = quarantine(path);
      if (to) renamed.push(to);
      else problems.push(`${path} could not be renamed; delete it before using git in that folder`);
    }
    return { renamed, problems };
  };
}
