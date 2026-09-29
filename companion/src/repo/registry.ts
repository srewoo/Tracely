import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { RepoRecordSchema, TracelyError, type RepoRecord } from '@tracely/shared';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { paths } from '../paths';

export function repoIdFor(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

export async function loadRepos(): Promise<RepoRecord[]> {
  try {
    return z.array(RepoRecordSchema).parse(JSON.parse(await readFile(paths.repos(), 'utf8')));
  } catch (err) {
    if (isNotFound(err)) return [];
    throw err;
  }
}

export async function getRepo(repoId: string): Promise<RepoRecord> {
  const repo = (await loadRepos()).find((r) => r.repoId === repoId);
  if (!repo) throw new TracelyError('BAD_REQUEST', 'Unknown repository.');
  return repo;
}

export async function upsertRepo(record: RepoRecord): Promise<void> {
  const others = (await loadRepos()).filter((r) => r.repoId !== record.repoId);
  await writeJsonAtomic(paths.repos(), [...others, record]);
}

export async function removeRepo(repoId: string): Promise<void> {
  await writeJsonAtomic(paths.repos(), (await loadRepos()).filter((r) => r.repoId !== repoId));
}
