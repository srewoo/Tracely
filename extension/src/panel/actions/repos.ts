import { z } from 'zod';
import { RepoRecordSchema, RepoStatusSchema, type RepoRecord } from '@tracely/shared';
import { companion } from '../api';
import { gitTokenFor } from '../settings-schema';
import { activeRepo, activeRepoId, repoStatus, repos, settings } from '../state';
import { loadMap } from './map';
import { loadRuns } from './runs';

export type ConnectInput =
  | { readonly kind: 'folder'; readonly path: string }
  | { readonly kind: 'clone'; readonly url: string; readonly ref?: string };

/** The saved token for the repository's host, looked up each time so a replaced token is picked up. */
export function tokenFor(repo: RepoRecord | null): string | undefined {
  return repo?.source === 'clone' ? gitTokenFor(repo.url, settings.value) : undefined;
}

export async function loadRepos(): Promise<void> {
  repos.value = await companion('repo.list', {}, z.array(RepoRecordSchema));
}

export async function refreshStatus(): Promise<void> {
  const repo = activeRepo.value;
  repoStatus.value = repo ? await companion('repo.status', { repoId: repo.repoId }, RepoStatusSchema, { tokenId: tokenFor(repo) }) : null;
}

export async function selectRepo(repoId: string): Promise<void> {
  activeRepoId.value = repoId;
  repoStatus.value = null;
  await Promise.all([refreshStatus(), loadRuns()]);
  void loadMap();
}

export async function connectRepo(input: ConnectInput): Promise<void> {
  const payload = input.kind === 'folder'
    ? { kind: input.kind, path: input.path }
    : { kind: input.kind, url: input.url, ...(input.ref ? { ref: input.ref } : {}) };
  const tokenId = input.kind === 'clone' ? gitTokenFor(input.url, settings.value) : undefined;
  const record = await companion('repo.connect', payload, RepoRecordSchema, { tokenId });
  await loadRepos();
  await selectRepo(record.repoId);
}

export async function refreshClone(): Promise<void> {
  const repo = activeRepo.value;
  if (!repo) return;
  repoStatus.value = await companion('repo.refresh', { repoId: repo.repoId }, RepoStatusSchema, { tokenId: tokenFor(repo) });
}

export async function deleteRepo(repoId: string): Promise<void> {
  await companion('repo.delete', { repoId }, z.object({}));
  await loadRepos();
  if (activeRepoId.value !== repoId) return;
  const next = repos.value?.[0]?.repoId;
  if (next) {
    await selectRepo(next);
  } else {
    activeRepoId.value = null;
    repoStatus.value = null;
  }
}

export async function deepenHistory(): Promise<void> {
  const repo = activeRepo.value;
  if (!repo) return;
  repoStatus.value = await companion('repo.deepen', { repoId: repo.repoId }, RepoStatusSchema, { tokenId: tokenFor(repo) });
}

export async function linkWorkingCopy(path: string | null): Promise<void> {
  const repo = activeRepo.value;
  if (!repo) return;
  await companion('repo.link', { repoId: repo.repoId, path }, RepoRecordSchema);
  await loadRepos();
}

const CleanupSchema = z.array(z.object({ repoId: z.string(), name: z.string(), lastUsedAt: z.string() }));

export function unusedClones(days = 30) {
  return companion('repo.cleanup', { olderThanDays: days, dryRun: true }, CleanupSchema);
}

export async function cleanUpClones(days = 30): Promise<number> {
  const removed = await companion('repo.cleanup', { olderThanDays: days, dryRun: false }, CleanupSchema);
  await loadRepos();
  const active = activeRepoId.value;
  if (active && !repos.value?.some((r) => r.repoId === active)) {
    const next = repos.value?.[0]?.repoId;
    if (next) await selectRepo(next);
    else activeRepoId.value = null;
  }
  return removed.length;
}
