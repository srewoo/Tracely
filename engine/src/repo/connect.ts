import { TracelyError, type RepoRecord } from '@tracely/shared';
import { removeRepoDrafts } from '../fix/store';
import { exists } from '../fsutil';
import { downloadCommit, remoteHead } from '../git/clone';
import type { RemoteOptions } from '../git/remote';
import { closeRepo, openRepo, readHead } from '../git/repo';
import { paths, tracelyHome } from '../paths';
import { realpath, remove, stat } from '../platform/fs';
import { basename, dirname, isAbsolute, join, normalize } from '../platform/path';
import { removeRepo, repoIdFor, upsertRepo } from './registry';
import { repoNameFromUrl, validateRemoteUrl } from './url';

export interface CloneInput {
  readonly url: string;
  readonly ref?: string | undefined;
  readonly token?: string | undefined;
  readonly tokenId?: string | undefined;
}

function insideClones(path: string): string {
  if (dirname(normalize(path)) !== paths.clones()) throw new TracelyError('INTERNAL', 'Refusing to modify a path outside the clones directory.');
  return path;
}

/** Checks that a folder is the top of a Git repository Tracely can read, and returns its real path. */
export async function checkRepoFolder(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new TracelyError('BAD_REQUEST', 'Use an absolute folder path.');
  if (!(await exists(path)) || (await stat(path)).kind !== 'directory') throw new TracelyError('NOT_A_REPO', "That folder doesn't exist.");
  const top = await realpath(path);
  if (!(await exists(join(top, '.git')))) throw new TracelyError('NOT_A_REPO', "Choose the repository's top folder, the one with .git in it.");
  closeRepo(top);
  await readHead(await openRepo(top));
  return top;
}

export async function connectFolder(path: string): Promise<RepoRecord> {
  const top = await checkRepoFolder(path);
  const record: RepoRecord = { repoId: repoIdFor(`folder:${top}`), source: 'folder', name: basename(top), path: top, createdAt: new Date().toISOString() };
  await upsertRepo(record);
  return record;
}

/** A full or abbreviated commit SHA pins the clone to one commit instead of following a branch. */
export const isCommitSha = (ref: string | undefined): ref is string => typeof ref === 'string' && /^[0-9a-f]{7,40}$/i.test(ref);
export const isPinned = (rec: RepoRecord): boolean => rec.source === 'clone' && isCommitSha(rec.ref);

export async function connectClone(input: CloneInput): Promise<RepoRecord> {
  const url = validateRemoteUrl(input.url);
  // The server lists refs, not commits, so a SHA is checked for access only; the download verifies it exists.
  if ((await remoteHead(url, isCommitSha(input.ref) ? undefined : input.ref, { token: input.token })) === null) {
    throw new TracelyError('CLONE_NOT_FOUND', `Branch or tag "${input.ref ?? 'HEAD'}" not found.`);
  }
  const repoId = repoIdFor(`clone:${url}#${input.ref ?? ''}`);
  const record: RepoRecord = {
    repoId,
    source: 'clone',
    name: repoNameFromUrl(url),
    path: join(paths.clones(), repoId),
    url,
    ...(input.ref ? { ref: input.ref } : {}),
    ...(input.tokenId ? { tokenId: input.tokenId } : {}),
    createdAt: new Date().toISOString(),
  };
  await upsertRepo(record);
  return record;
}

/** Whether a repository's Git data is here. A clone's HEAD is written last, so half a download doesn't count. */
export const isOnDisk = (rec: RepoRecord): Promise<boolean> => exists(join(rec.path, '.git', 'HEAD'));

async function download(rec: RepoRecord, opts: RemoteOptions): Promise<void> {
  // Records saved by an earlier version are checked again before anything contacts them.
  const url = validateRemoteUrl(rec.url ?? '');
  await downloadCommit(insideClones(rec.path), url, isCommitSha(rec.ref) ? { commit: rec.ref.toLowerCase() } : { ref: rec.ref }, opts);
}

export async function ensureClone(rec: RepoRecord, opts: RemoteOptions = {}): Promise<void> {
  if (rec.source !== 'clone' || !rec.url || (await isOnDisk(rec))) return;
  closeRepo(rec.path);
  await remove(insideClones(rec.path));
  await download(rec, opts);
}

export async function refreshClone(rec: RepoRecord, opts: RemoteOptions = {}): Promise<void> {
  if (rec.source !== 'clone') throw new TracelyError('BAD_REQUEST', 'Only managed clones can be refreshed.');
  if (!(await isOnDisk(rec))) return ensureClone(rec, opts);
  if (isPinned(rec)) return; // A pinned commit never moves.
  await download(rec, opts);
}

/**
 * Removes the clone, the connection, and the caches derived from the code (map, symbol index, review ledger). Past
 * analyses and dismissals stay, as the panel promises, and come back if the repository is reconnected.
 */
export async function deleteRepo(rec: RepoRecord): Promise<void> {
  closeRepo(rec.path);
  if (rec.source === 'clone') await remove(insideClones(rec.path));
  for (const file of [`${rec.repoId}.json`, `${rec.repoId}.symbols.json`]) await remove(join(tracelyHome(), 'maps', file));
  await remove(join(tracelyHome(), 'coverage', rec.repoId));
  await removeRepoDrafts(rec.repoId);
  await removeRepo(rec.repoId);
}
