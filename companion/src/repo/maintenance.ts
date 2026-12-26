import { isAbsolute, join } from 'node:path';
import { TracelyError, type RepoRecord } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { exists } from '../fsutil';
import { log } from '../log';
import { deleteRepo, isPinned, refreshClone } from './connect';
import { remoteHead, runGit } from './git';
import { auth } from './url';
import { isRepoBusy } from './lock';
import { loadRepos, upsertRepo } from './registry';

const MAX_DEPTH = 500;
const DEEPEN_BY = 50;

/** Marks a repository as used, for unused-clone cleanup. */
export async function touchRepo(rec: RepoRecord): Promise<void> {
  await upsertRepo({ ...rec, lastUsedAt: new Date().toISOString() });
}

/** Refreshes a clone whose branch moved, so analyses run on the latest commit. Offline is not an error. */
export async function freshen(rec: RepoRecord, token?: string): Promise<void> {
  if (rec.source !== 'clone' || !rec.url || isPinned(rec)) return;
  try {
    const [head, local] = await Promise.all([
      remoteHead(rec.url, rec.ref, token),
      runGit(['rev-parse', 'HEAD'], { cwd: rec.path }).then((r) => r.stdout.trim()),
    ]);
    if (head && head !== local) await refreshClone(rec, token);
  } catch (err) {
    if (isCancelError(err)) throw err;
    log('warn', 'could not check whether the clone is current', err);
  }
}

export async function cloneDepth(rec: RepoRecord): Promise<number> {
  return Number((await runGit(['rev-list', '--count', 'HEAD'], { cwd: rec.path })).stdout.trim()) || 0;
}

/** Fetches 50 more commits of history, up to 500, for blame and change review. */
export async function deepen(rec: RepoRecord, token?: string): Promise<number> {
  if (rec.source !== 'clone') throw new TracelyError('BAD_REQUEST', 'Only managed clones have limited history.');
  const depth = await cloneDepth(rec);
  if (depth >= MAX_DEPTH) return depth;
  await runGit(['fetch', `--deepen=${Math.min(DEEPEN_BY, MAX_DEPTH - depth)}`, 'origin'], { cwd: rec.path, ...auth(rec.url ?? '', token), timeoutMs: 600_000 });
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
  if (!isAbsolute(path) || !(await exists(join(path, '.git')))) throw new TracelyError('NOT_A_REPO');
  const remotes = (await runGit(['remote', '-v'], { cwd: path })).stdout;
  if (!remotes.split('\n').some((line) => normalizeUrl(line.split(/\s+/)[1] ?? '') === normalizeUrl(rec.url ?? ''))) {
    throw new TracelyError('BAD_REQUEST', "That working copy's remote doesn't match this repository.");
  }
  const linked = { ...rec, localPath: path };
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
