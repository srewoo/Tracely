import { TracelyError, type RepoRecord } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { downloadHistory, remoteHead } from '../git/clone';
import { countCommits } from '../git/history';
import type { RemoteOptions } from '../git/remote';
import { openRepo, readHead } from '../git/repo';
import { log } from '../log';
import { checkRepoFolder, deleteRepo, isPinned, refreshClone } from './connect';
import { isRepoBusy } from './lock';
import { loadRepos, upsertRepo } from './registry';
import { validateRemoteUrl } from './url';

const MAX_DEPTH = 500;
const DEEPEN_BY = 50;

/** Marks a repository as used, for unused-clone cleanup. */
export async function touchRepo(rec: RepoRecord): Promise<void> {
  await upsertRepo({ ...rec, lastUsedAt: new Date().toISOString() });
}

/** Refreshes a clone whose branch moved, so analyses run on the latest commit. Offline is not an error. */
export async function freshen(rec: RepoRecord, opts: RemoteOptions = {}): Promise<void> {
  if (rec.source !== 'clone' || !rec.url || isPinned(rec)) return;
  try {
    const [head, local] = await Promise.all([remoteHead(rec.url, rec.ref, opts), openRepo(rec.path).then(readHead)]);
    if (head && head.sha !== local.sha) await refreshClone(rec, opts);
  } catch (err) {
    if (isCancelError(err)) throw err;
    log('warn', 'could not check whether the clone is current', err);
  }
}

export const cloneDepth = (rec: RepoRecord): Promise<number> => countCommits(rec.path, Infinity);

/** Fetches 50 more commits of history, up to 500, for risk ranking and change review. */
export async function deepen(rec: RepoRecord, opts: RemoteOptions = {}): Promise<number> {
  if (rec.source !== 'clone') throw new TracelyError('BAD_REQUEST', 'Only managed clones have limited history.');
  const depth = await cloneDepth(rec);
  if (depth >= MAX_DEPTH) return depth;
  await downloadHistory(rec.path, validateRemoteUrl(rec.url ?? ''), Math.min(DEEPEN_BY, MAX_DEPTH - depth), opts);
  return cloneDepth(rec);
}

const normalizeUrl = (u: string): string => u.trim().replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/i, '').replace(/^[\w.-]+@([\w.-]+):/, '$1/').replace(/\.git\/?$/i, '').toLowerCase();

/** Links the user's own working copy to a managed clone, so its uncommitted changes can be analyzed. */
export async function linkWorkingCopy(rec: RepoRecord, path: string | null): Promise<RepoRecord> {
  if (rec.source !== 'clone' || !rec.url) throw new TracelyError('BAD_REQUEST', 'Only managed clones can link a working copy.');
  if (path === null) {
    const { localPath: _unlinked, ...rest } = rec;
    await upsertRepo(rest);
    return rest;
  }
  const top = await checkRepoFolder(path);
  const remotes = [...(await openRepo(top)).config].filter(([key]) => /^remote\..*\.(push)?url$/.test(key)).map(([, url]) => url);
  if (!remotes.some((url) => normalizeUrl(url) === normalizeUrl(rec.url ?? ''))) {
    throw new TracelyError('BAD_REQUEST', "That working copy's remote doesn't match this repository.");
  }
  const linked = { ...rec, localPath: top };
  await upsertRepo(linked);
  return linked;
}

/** Clones not used in `days` days. With dryRun false they are deleted (folders are never touched). */
export async function cleanupClones(days: number, dryRun: boolean): Promise<Array<{ repoId: string; name: string; lastUsedAt: string }>> {
  const cutoff = Date.now() - days * 86_400_000;
  // A clone some analysis is using right now is never stale.
  const stale = (await loadRepos()).filter((r) => r.source === 'clone' && Date.parse(r.lastUsedAt ?? r.createdAt) < cutoff && !isRepoBusy(r.repoId));
  if (!dryRun) for (const r of stale) await deleteRepo(r);
  return stale.map((r) => ({ repoId: r.repoId, name: r.name, lastUsedAt: r.lastUsedAt ?? r.createdAt }));
}
