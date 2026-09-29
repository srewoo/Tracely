import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RepoRecord, RepoStatus } from '@tracely/shared';
import { dirSize, exists } from '../fsutil';
import { log } from '../log';
import { cachedMap, mapKey } from '../analysis/map';
import { isPinned } from './connect';
import { remoteHead, runGit } from './git';
import { cloneDepth } from './maintenance';

async function lastUpdated(repoPath: string): Promise<string> {
  const fetchHead = join(repoPath, '.git', 'FETCH_HEAD');
  const file = (await exists(fetchHead)) ? fetchHead : join(repoPath, '.git', 'HEAD');
  return (await stat(file)).mtime.toISOString();
}

async function freshness(rec: RepoRecord, sha: string, token?: string): Promise<boolean | null> {
  if (rec.source !== 'clone' || !rec.url) return null;
  try {
    const head = await remoteHead(rec.url, rec.ref, token);
    return head === null ? null : head === sha;
  } catch (err) {
    // Offline or unauthenticated: freshness is unknown, which the UI shows as such.
    log('warn', 'freshness check failed', err);
    return null;
  }
}

export async function repoStatus(rec: RepoRecord, token?: string): Promise<RepoStatus> {
  if (!(await exists(join(rec.path, '.git')))) {
    return { repoId: rec.repoId, cloned: false, sha: null, ref: rec.ref ?? null, fresh: null, sizeBytes: 0, updatedAt: null };
  }
  const sha = (await runGit(['rev-parse', 'HEAD'], { cwd: rec.path })).stdout.trim();
  const ref = rec.ref ?? (await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: rec.path })).stdout.trim();
  const isClone = rec.source === 'clone';
  const pinned = isPinned(rec);
  const [map, current] = await Promise.all([cachedMap(rec.repoId), mapKey(rec.path)]);
  return {
    repoId: rec.repoId,
    cloned: true,
    sha,
    ref,
    fresh: pinned ? true : await freshness(rec, sha, token),
    sizeBytes: isClone ? await dirSize(rec.path) : 0,
    updatedAt: isClone ? await lastUpdated(rec.path) : null,
    ...(isClone ? { depth: await cloneDepth(rec) } : {}),
    ...(map ? { mapFresh: map.key === current.key } : {}),
    pinned,
  };
}
