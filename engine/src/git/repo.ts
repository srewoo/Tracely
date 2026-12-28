import { TracelyError } from '@tracely/shared';
import { isNotFound } from '../fsutil';
import { readFile, readText, stat } from '../platform/fs';
import { dirname, join } from '../platform/path';
import { paths } from '../paths';
import { ObjectStore } from './store';

/** One Git repository on disk. Everything here only reads. */
export interface Repo {
  readonly path: string;
  readonly gitDir: string;
  readonly store: ObjectStore;
  /** `section.key` or `section.name.key`, lower-case except the name. */
  readonly config: ReadonlyMap<string, string>;
}

export interface Head {
  readonly sha: string;
  /** The branch checked out, or null when HEAD points straight at a commit. */
  readonly branch: string | null;
}

/** Tracely's own clone: a `.git` folder with no files beside it. */
export const isManagedClone = (path: string): boolean => dirname(path) === paths.clones();

const optional = async (path: string): Promise<string | null> => {
  try {
    return await readText(path);
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
};

/** The settings Tracely looks at. Includes, and quoting beyond plain quotes, are not needed for them. */
export function parseConfig(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let section = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const header = /^\[([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\]/.exec(line);
    if (header) { section = (header[1] ?? '').toLowerCase() + (header[2] === undefined ? '' : `.${header[2]}`); continue; }
    const entry = /^([\w-]+)\s*(?:=\s*(.*))?$/.exec(line);
    if (entry && section) out.set(`${section}.${(entry[1] ?? '').toLowerCase()}`, (entry[2] ?? 'true').replace(/\s[#;].*$/, '').replace(/^"(.*)"$/, '$1'));
  }
  return out;
}

const open = new Map<string, Repo>();

/** Forgets what was read of a repository, for one that was deleted. */
export function closeRepo(path: string): void {
  open.delete(path);
}

export async function openRepo(path: string): Promise<Repo> {
  const cached = open.get(path);
  if (cached) return cached;
  const gitDir = join(path, '.git');
  const info = await stat(gitDir).catch((err: unknown) => {
    if (isNotFound(err)) throw new TracelyError('NOT_A_REPO');
    throw err;
  });
  if (info.kind !== 'directory') throw new TracelyError('NOT_A_REPO', 'This folder is a linked worktree or a submodule: its Git data is in another folder. Connect the main repository folder instead.');
  const config = parseConfig((await optional(join(gitDir, 'config'))) ?? '');
  if ((config.get('extensions.objectformat') ?? 'sha1') !== 'sha1') throw new TracelyError('NOT_A_REPO', 'This repository uses SHA-256 object names, which Tracely cannot read yet.');
  if (config.get('extensions.refstorage') === 'reftable') throw new TracelyError('NOT_A_REPO', 'This repository stores its branches in the reftable format, which Tracely cannot read yet.');
  const repo: Repo = { path, gitDir, store: new ObjectStore(gitDir), config };
  await repo.store.refresh();
  open.set(path, repo);
  return repo;
}

async function packedRef(repo: Repo, name: string): Promise<string | null> {
  const text = await optional(join(repo.gitDir, 'packed-refs'));
  const line = text?.split('\n').find((l) => l.endsWith(` ${name}`));
  return line ? line.slice(0, 40) : null;
}

/** The id a full ref name points at, following symbolic refs. */
async function readRef(repo: Repo, name: string, depth = 0): Promise<string | null> {
  const loose = (await optional(join(repo.gitDir, name)).catch(() => null))?.trim();
  if (loose?.startsWith('ref: ')) return depth < 5 ? readRef(repo, loose.slice(5).trim(), depth + 1) : null;
  if (loose && /^[0-9a-f]{40}$/.test(loose)) return loose;
  return packedRef(repo, name);
}

export async function readHead(repo: Repo): Promise<Head> {
  const raw = (await optional(join(repo.gitDir, 'HEAD')))?.trim() ?? '';
  const ref = raw.startsWith('ref: ') ? raw.slice(5).trim() : null;
  const sha = ref ? await readRef(repo, ref) : raw;
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) throw new TracelyError('NOT_A_REPO', 'This repository has no commits yet.');
  return { sha, branch: ref?.replace(/^refs\/heads\//, '') ?? null };
}

/** The commit a branch, tag, remote branch or commit id names, looked up in Git's own order. Null when there is none. */
export async function resolveCommit(repo: Repo, name: string): Promise<string | null> {
  if (/^[0-9a-f]{40}$/.test(name)) return repo.store.peel(name);
  for (const full of [name === 'HEAD' ? 'HEAD' : '', `refs/${name}`, `refs/tags/${name}`, `refs/heads/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`]) {
    const id = full ? await readRef(repo, full) : null;
    if (id) return repo.store.peel(id);
  }
  const id = /^[0-9a-f]{4,40}$/i.test(name) ? await repo.store.expand(name.toLowerCase()) : null;
  return id ? repo.store.peel(id) : null;
}

/** Commits whose parents were left out of a shallow clone. */
export async function shallowCommits(repo: Repo): Promise<Set<string>> {
  return new Set(((await optional(join(repo.gitDir, 'shallow'))) ?? '').split('\n').filter(Boolean));
}

export const readGitFile = (repo: Repo, name: string): Promise<Uint8Array> => readFile(join(repo.gitDir, name));
export const readGitText = (repo: Repo, name: string): Promise<string | null> => optional(join(repo.gitDir, name));
