import { TracelyError, type RepoRecord } from '@tracely/shared';
import { openRepo, readHead } from '../git/repo';

/**
 * The repository as it is in the user's linked working copy, uncommitted changes included. It is only read.
 * It must be on the commit Tracely has, so a finding's commit means the same in both.
 */
export async function localCopy(rec: RepoRecord): Promise<RepoRecord> {
  if (rec.source !== 'clone' || !rec.localPath) throw new TracelyError('BAD_REQUEST', 'Link your working copy to this repository first.');
  const [local, clone] = await Promise.all([rec.localPath, rec.path].map(async (path) => (await readHead(await openRepo(path))).sha));
  if (local !== clone) {
    throw new TracelyError('BAD_REQUEST', `Your working copy is on ${local?.slice(0, 7)} but Tracely's clone is on ${clone?.slice(0, 7)}. Refresh the clone or check out the same commit.`);
  }
  return { ...rec, path: rec.localPath };
}
