import type { RepoRecord, RepoStatus } from '@tracely/shared';
import { cachedMap, mapKey } from '../analysis/map';
import { dirSize } from '../fsutil';
import { remoteHead } from '../git/clone';
import { openRepo, readHead } from '../git/repo';
import { log } from '../log';
import { stat } from '../platform/fs';
import { join } from '../platform/path';
import { isOnDisk, isPinned } from './connect';
import { cloneDepth } from './maintenance';

/** When the clone last looked different: its HEAD file is written at the end of every download. */
const lastUpdated = async (repoPath: string): Promise<string> => new Date((await stat(join(repoPath, '.git', 'HEAD'))).mtimeMs).toISOString();

async function freshness(rec: RepoRecord, sha: string, token?: string): Promise<boolean | null> {
  if (rec.source !== 'clone' || !rec.url) return null;
  try {
    const head = await remoteHead(rec.url, rec.ref, { token });
    return head === null ? null : head.sha === sha;
  } catch (err) {
    // Offline or unauthenticated: freshness is unknown, which the UI shows as such.
    log('warn', 'freshness check failed', err);
    return null;
  }
}

export async function repoStatus(rec: RepoRecord, token?: string): Promise<RepoStatus> {
  if (!(await isOnDisk(rec))) {
    return { repoId: rec.repoId, cloned: false, sha: null, ref: rec.ref ?? null, fresh: null, sizeBytes: 0, updatedAt: null };
  }
  const { sha, branch } = await readHead(await openRepo(rec.path));
  const ref = rec.ref ?? branch ?? 'HEAD';
  const isClone = rec.source === 'clone';
  const pinned = isPinned(rec);
  const [map, current] = await Promise.all([cachedMap(rec.repoId), mapKey(rec.path)]);
  return {
    repoId: rec.repoId,
    cloned: true,
    sha,
    ref,
    fresh: pinned ? true : await freshness(rec, sha, token),
    sizeBytes: isClone ? await dirSize(join(rec.path, '.git')) : 0,
    updatedAt: isClone ? await lastUpdated(rec.path) : null,
    ...(isClone ? { depth: await cloneDepth(rec) } : {}),
    ...(map ? { mapFresh: map.key === current.key } : {}),
    pinned,
  };
}
