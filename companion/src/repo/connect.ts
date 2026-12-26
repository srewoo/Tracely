import { mkdir, rm } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { TracelyError, type RepoRecord } from '@tracely/shared';
import { currentSignal } from '../cancel';
import { removeRepoDrafts } from '../fix/store';
import { exists, isDirectory } from '../fsutil';
import { paths, tracelyHome } from '../paths';
import { cloneArgs, remoteHead, runGit } from './git';
import { removeRepo, repoIdFor, upsertRepo } from './registry';
import { auth, repoNameFromUrl, validateRemoteUrl } from './url';

export interface CloneInput {
  readonly url: string;
  readonly ref?: string;
  readonly token?: string;
  readonly tokenId?: string;
}

function insideClones(path: string): string {
  const root = resolve(paths.clones());
  const target = resolve(path);
  if (!target.startsWith(root + sep)) {
    throw new TracelyError('INTERNAL', 'Refusing to modify a path outside the clones directory.');
  }
  return target;
}

export async function connectFolder(path: string): Promise<RepoRecord> {
  if (!isAbsolute(path)) throw new TracelyError('BAD_REQUEST', 'Use an absolute folder path.');
  if (!(await isDirectory(path))) throw new TracelyError('NOT_A_REPO', "That folder doesn't exist.");
  const top = (await runGit(['rev-parse', '--show-toplevel'], { cwd: path })).stdout.trim();
  const record: RepoRecord = {
    repoId: repoIdFor(`folder:${top}`),
    source: 'folder',
    name: basename(top),
    path: top,
    createdAt: new Date().toISOString(),
  };
  await upsertRepo(record);
  return record;
}

/** A full or abbreviated commit SHA pins the clone to one commit instead of following a branch. */
export const isCommitSha = (ref: string | undefined): ref is string => typeof ref === 'string' && /^[0-9a-f]{7,40}$/i.test(ref);
export const isPinned = (rec: RepoRecord): boolean => rec.source === 'clone' && isCommitSha(rec.ref);

export async function connectClone(input: CloneInput): Promise<RepoRecord> {
  const url = validateRemoteUrl(input.url);
  // ls-remote lists refs, not commits, so a SHA is checked for access only; the fetch verifies it exists.
  if ((await remoteHead(url, isCommitSha(input.ref) ? undefined : input.ref, input.token)) === null) {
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

export async function ensureClone(rec: RepoRecord, token?: string): Promise<void> {
  if (rec.source !== 'clone' || !rec.url) return;
  if (await exists(join(rec.path, '.git'))) return;
  const target = insideClones(rec.path);
  // Records saved by an earlier version are checked again before anything contacts them.
  const url = validateRemoteUrl(rec.url);
  await mkdir(paths.clones(), { recursive: true });
  await rm(target, { recursive: true, force: true });
  if (!isCommitSha(rec.ref)) {
    await runGit(cloneArgs(url, target, rec.ref), { ...auth(url, token), timeoutMs: 600_000, signal: currentSignal() });
    return;
  }
  await mkdir(target, { recursive: true });
  await runGit(['init', '-q'], { cwd: target });
  await runGit(['remote', 'add', 'origin', '--', url], { cwd: target });
  await runGit(['fetch', '--depth', '1', 'origin', rec.ref], { cwd: target, ...auth(url, token), timeoutMs: 600_000, signal: currentSignal() });
  await runGit(['checkout', '-q', '--detach', 'FETCH_HEAD'], { cwd: target });
}

export async function refreshClone(rec: RepoRecord, token?: string): Promise<void> {
  if (rec.source !== 'clone') throw new TracelyError('BAD_REQUEST', 'Only managed clones can be refreshed.');
  if (!(await exists(join(rec.path, '.git')))) return ensureClone(rec, token);
  if (isPinned(rec)) return; // A pinned commit never moves.
  await runGit(['fetch', '--depth', '1', 'origin', rec.ref ?? 'HEAD'], { cwd: rec.path, ...auth(rec.url ?? '', token), timeoutMs: 600_000, signal: currentSignal() });
  await runGit(['reset', '--hard', 'FETCH_HEAD'], { cwd: rec.path });
}

/**
 * Removes the clone, the connection, and the caches derived from the code (map, symbol index, review ledger). Past
 * analyses and dismissals stay, as the panel promises, and come back if the repository is reconnected.
 */
export async function deleteRepo(rec: RepoRecord): Promise<void> {
  if (rec.source === 'clone') await rm(insideClones(rec.path), { recursive: true, force: true });
  for (const file of [`${rec.repoId}.json`, `${rec.repoId}.symbols.json`]) await rm(join(tracelyHome(), 'maps', file), { force: true });
  await rm(join(tracelyHome(), 'coverage', rec.repoId), { recursive: true, force: true });
  await removeRepoDrafts(rec.repoId);
  await removeRepo(rec.repoId);
}
