import { TracelyError } from '@tracely/shared';
import { isNotFound } from '../fsutil';
import { readText, readdir, remove, stat, writeFile } from '../platform/fs';
import { join } from '../platform/path';
import { indexPack } from './pack-index';
import { connectRemote, fetchPack, listRefs, type FetchReply, type Remote, type RemoteOptions } from './remote';
import { closeRepo, openRepo, readHead, shallowCommits } from './repo';

export interface RemoteHead {
  readonly sha: string;
  /** The branch it is the tip of, when there is one. */
  readonly branch: string | null;
}

/** Tries a name the way `git clone --branch` does: a branch first, then a tag, then a full ref name. */
async function findRef(remote: Remote, ref: string | undefined, opts: RemoteOptions): Promise<RemoteHead | null> {
  if (!ref || ref === 'HEAD') {
    const head = (await listRefs(remote, ['HEAD'], opts)).find((r) => r.name === 'HEAD');
    return head ? { sha: head.id, branch: head.target?.replace(/^refs\/heads\//, '') ?? null } : null;
  }
  const names = [`refs/heads/${ref}`, `refs/tags/${ref}`, ...(ref.startsWith('refs/') ? [ref] : [])];
  const refs = await listRefs(remote, names, opts);
  const hit = names.map((n) => refs.find((r) => r.name === n)).find((r) => r !== undefined);
  return hit ? { sha: hit.peeled ?? hit.id, branch: hit.name.startsWith('refs/heads/') ? hit.name.slice(11) : null } : null;
}

/** The commit a branch or tag points at on the server, or null when it doesn't exist. */
export async function remoteHead(url: string, ref: string | undefined, opts: RemoteOptions): Promise<RemoteHead | null> {
  return findRef(await connectRemote(url, opts), ref, opts);
}

const packDir = (path: string): string => join(path, '.git', 'objects', 'pack');

async function savePack(path: string, reply: FetchReply): Promise<string | null> {
  const { name, idx, count } = indexPack(reply.pack);
  if (count === 0) return null;
  // The index goes last: a pack without one is ignored, so a write that stops halfway leaves nothing broken.
  await writeFile(join(packDir(path), `pack-${name}.pack`), reply.pack);
  await writeFile(join(packDir(path), `pack-${name}.idx`), idx);
  return `pack-${name}`;
}

async function resolveWanted(remote: Remote, ref: string | undefined, commit: string | undefined, opts: RemoteOptions): Promise<RemoteHead> {
  if (commit?.length === 40) return { sha: commit, branch: null };
  const head = await findRef(remote, commit ?? ref, opts);
  if (head) return head;
  throw new TracelyError('CLONE_NOT_FOUND', commit ? 'Use the full 40-character commit id: Git servers do not look up shortened ones.' : `Branch or tag "${ref ?? 'HEAD'}" not found.`);
}

/** Keeps the new pack and the one before it: a fix can still be drafted for the commit analyzed last. */
async function removeOldPacks(path: string, kept: string): Promise<void> {
  const others = (await readdir(packDir(path))).map((e) => e.name).filter((n) => n.endsWith('.idx') && !n.startsWith(kept));
  const times = new Map(await Promise.all(others.map(async (n) => [n, (await stat(join(packDir(path), n))).mtimeMs] as const)));
  for (const idx of others.sort((a, b) => (times.get(b) ?? 0) - (times.get(a) ?? 0)).slice(1)) {
    await remove(join(packDir(path), idx));
    await remove(join(packDir(path), idx.replace(/\.idx$/, '.pack')));
  }
}

/** Downloads one commit without history into `path`, replacing what an earlier download left there. */
export async function downloadCommit(path: string, url: string, target: { ref?: string | undefined; commit?: string | undefined }, opts: RemoteOptions): Promise<void> {
  const remote = await connectRemote(url, opts);
  const { sha, branch } = await resolveWanted(remote, target.ref, target.commit, opts);
  const reply = await fetchPack(remote, { want: sha, shallow: [], depth: 1 }, opts);
  const kept = await savePack(path, reply);
  const git = join(path, '.git');
  await writeFile(join(git, 'shallow'), reply.shallow.map((s) => `${s}\n`).join(''));
  if (branch) await writeFile(join(git, 'refs', 'heads', branch), `${sha}\n`);
  // HEAD goes last: until it is there, the clone counts as missing and is downloaded again.
  await writeFile(join(git, 'HEAD'), branch ? `ref: refs/heads/${branch}\n` : `${sha}\n`);
  closeRepo(path);
  if (kept) await removeOldPacks(path, kept);
}

/** Adds the tip of another branch, to compare against. Returns its commit. */
export async function downloadBase(path: string, url: string, ref: string, opts: RemoteOptions): Promise<string> {
  const repo = await openRepo(path);
  const remote = await connectRemote(url, opts);
  const full = /^[0-9a-f]{40}$/.test(ref) ? ref : undefined;
  const { sha } = await resolveWanted(remote, ref, full, opts);
  if (await repo.store.has(sha)) return sha;
  const reply = await fetchPack(remote, { want: sha, have: (await readHead(repo)).sha, shallow: [...(await shallowCommits(repo))], depth: 1 }, opts);
  await savePack(path, reply);
  await updateShallow(path, reply);
  await repo.store.refresh();
  return sha;
}

async function updateShallow(path: string, reply: FetchReply): Promise<void> {
  const file = join(path, '.git', 'shallow');
  const before = await readText(file).catch((err: unknown) => { if (isNotFound(err)) return ''; throw err; });
  const now = new Set([...before.split('\n').filter(Boolean), ...reply.shallow]);
  for (const id of reply.unshallow) now.delete(id);
  await writeFile(file, [...now].map((s) => `${s}\n`).join(''));
}

/** Downloads `by` more commits of history behind what is already here. */
export async function downloadHistory(path: string, url: string, by: number, opts: RemoteOptions): Promise<void> {
  const repo = await openRepo(path);
  const { sha } = await readHead(repo);
  const reply = await fetchPack(await connectRemote(url, opts), { want: sha, have: sha, shallow: [...(await shallowCommits(repo))], depth: by, deepen: true }, opts);
  if (reply.pack.length > 0) await savePack(path, reply);
  await updateShallow(path, reply);
  await repo.store.refresh();
}
