import { RepoMapSchema } from '@tracely/shared';
import { companion, toErrorPayload } from '../api';
import { activeRepo, repoMap, repoStatus } from '../state';
import { tokenFor } from './repos';
import { loadRuns } from './runs';

/** Builds or loads the code map and static findings for the active repository. Never throws. */
export async function loadMap(force = false): Promise<void> {
  const repo = activeRepo.value;
  if (!repo) {
    repoMap.value = { state: 'idle' };
    return;
  }
  repoMap.value = { state: 'building' };
  try {
    const map = await companion('repo.map', { repoId: repo.repoId, ...(force ? { force: true } : {}) }, RepoMapSchema, { tokenId: tokenFor(repo) });
    if (activeRepo.value?.repoId !== repo.repoId) return;
    repoMap.value = { state: 'ready', map };
    if (repoStatus.value) repoStatus.value = { ...repoStatus.value, mapFresh: true };
    await loadRuns();
  } catch (err) {
    repoMap.value = { state: 'error', error: toErrorPayload(err) };
  }
}
