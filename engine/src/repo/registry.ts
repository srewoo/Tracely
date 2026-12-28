import { readText } from '../platform/fs';
import { sha256Hex } from '../platform/hash';
import { z } from 'zod';
import { RepoRecordSchema, TracelyError, type RepoRecord } from '@tracely/shared';
import { isNotFound, writeJson } from '../fsutil';
import { paths } from '../paths';

export function repoIdFor(key: string): string {
  return sha256Hex(key).slice(0, 12);
}

export async function loadRepos(): Promise<RepoRecord[]> {
  try {
    return z.array(RepoRecordSchema).parse(JSON.parse(await readText(paths.repos())));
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
  await writeJson(paths.repos(), [...others, record]);
}

export async function removeRepo(repoId: string): Promise<void> {
  await writeJson(paths.repos(), (await loadRepos()).filter((r) => r.repoId !== repoId));
}
