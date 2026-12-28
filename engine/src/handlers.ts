import { EngineRequests } from '@tracely/shared';
import { defineHandler, type Handlers } from './host/dispatch';
import { startRun } from './investigate/run';
import { adapterFor } from './providers/index';
import { buildMap, cachedMap } from './analysis/map';
import { cancelRun } from './investigate/controller';
import { withFrozenFiles } from './git/worktree';
import { isRepoBusy, tryRepoLock, withRepoLock } from './repo/lock';
import { startScan } from './scan/scan';
import { draftTest } from './testing/draft';
import { applyFix } from './fix/apply';
import { draftFix } from './fix/draft';
import { estimateScope } from './scan/scope';
import { connectClone, connectFolder, deleteRepo, ensureClone, refreshClone } from './repo/connect';
import { getRepo, loadRepos } from './repo/registry';
import { repoStatus } from './repo/status';
import { checkGitToken } from './repo/token-check';
import { cleanupClones, deepen, linkWorkingCopy } from './repo/maintenance';
import { reanchorRun } from './store/reanchor';
import { redactRun } from './store/redact-run';
import { getRun, listRuns, reviewFinding, runsFor } from './store/runs';
import { qualityStats } from './store/quality';
import { loadVerdicts } from './store/verdicts';
import { checkJira, createJiraIssue } from './share/jira';

export const handlers: Handlers = {
  'repo.list': defineHandler(EngineRequests['repo.list'], async () => loadRepos()),
  'repo.connect': defineHandler(EngineRequests['repo.connect'], async (input) =>
    input.kind === 'folder' ? connectFolder(input.path) : connectClone(input)),
  'repo.status': defineHandler(EngineRequests['repo.status'], async ({ repoId, token }) =>
    repoStatus(await getRepo(repoId), token)),
  'repo.refresh': defineHandler(EngineRequests['repo.refresh'], async ({ repoId, token }) => tryRepoLock(repoId, async () => {
    const repo = await getRepo(repoId);
    await refreshClone(repo, { token });
    return repoStatus(repo, token);
  })),
  'repo.delete': defineHandler(EngineRequests['repo.delete'], async ({ repoId }) => tryRepoLock(repoId, async () => {
    await deleteRepo(await getRepo(repoId));
    return {};
  })),
  'provider.models': defineHandler(EngineRequests['provider.models'], async ({ provider, apiKey }) =>
    adapterFor(provider.kind).listModels(provider, apiKey)),
  'provider.check': defineHandler(EngineRequests['provider.check'], async ({ provider, model, apiKey }) => {
    await adapterFor(provider.kind).checkModel(provider, model, apiKey);
    return { reachable: true };
  }),
  'repo.deepen': defineHandler(EngineRequests['repo.deepen'], async ({ repoId, token }) => tryRepoLock(repoId, async () => {
    const repo = await getRepo(repoId);
    await deepen(repo, { token });
    return repoStatus(repo, token);
  })),
  'repo.link': defineHandler(EngineRequests['repo.link'], async ({ repoId, path }) => tryRepoLock(repoId, async () => linkWorkingCopy(await getRepo(repoId), path))),
  'repo.cleanup': defineHandler(EngineRequests['repo.cleanup'], async ({ olderThanDays, dryRun }) => cleanupClones(olderThanDays, dryRun)),
  'repo.map': defineHandler(EngineRequests['repo.map'], async ({ repoId, token, force }) => {
    // While an analysis holds the clone, show the last map rather than wait behind it.
    if (isRepoBusy(repoId) && !force) {
      const cached = await cachedMap(repoId);
      if (cached) return cached;
    }
    return withRepoLock(repoId, async () => {
      const repo = await getRepo(repoId);
      await ensureClone(repo, { token });
      return withFrozenFiles(repo.path, () => buildMap(repo, force === true));
    });
  }),
  'scan.estimate': defineHandler(EngineRequests['scan.estimate'], async ({ repoId, scope, token, reviewedBy }) => tryRepoLock(repoId, async () => {
    const repo = await getRepo(repoId);
    await ensureClone(repo, { token });
    return withFrozenFiles(repo.path, () => estimateScope(repo, scope, { token }, reviewedBy));
  })),
  'scan.start': defineHandler(EngineRequests['scan.start'], async (input, emit) => startScan(input, emit)),
  'tests.draft': defineHandler(EngineRequests['tests.draft'], async (input) => draftTest(input)),
  'fix.draft': defineHandler(EngineRequests['fix.draft'], async (input) => draftFix(input)),
  'fix.apply': defineHandler(EngineRequests['fix.apply'], async (input) => applyFix(input)),
  'git.check': defineHandler(EngineRequests['git.check'], async (input) => checkGitToken(input)),
  'jira.check': defineHandler(EngineRequests['jira.check'], async (auth) => checkJira(auth)),
  'jira.create': defineHandler(EngineRequests['jira.create'], async ({ projectKey, issueType, summary, description, ...auth }) => (
    createJiraIssue(auth, { projectKey, issueType, summary, description })
  )),
  'run.start': defineHandler(EngineRequests['run.start'], async (input, emit) => startRun(input, emit)),
  'run.cancel': defineHandler(EngineRequests['run.cancel'], async ({ runId }) => cancelRun(runId)),
  'quality.summary': defineHandler(EngineRequests['quality.summary'], async ({ repoId }) => {
    const verdicts = (await loadVerdicts()).filter((v) => repoId === undefined || v.repoId === repoId);
    return qualityStats(await runsFor(repoId), verdicts);
  }),
  'runs.list': defineHandler(EngineRequests['runs.list'], async ({ repoId }) => listRuns(repoId)),
  'runs.get': defineHandler(EngineRequests['runs.get'], async ({ runId }) => {
    const run = await getRun(runId);
    const repo = await getRepo(run.repoId).catch(() => null);
    return redactRun(repo && run.status === 'done' ? await reanchorRun(run, repo.path) : run);
  }),
  'finding.review': defineHandler(EngineRequests['finding.review'], async ({ runId, findingId, review }) => reviewFinding(runId, findingId, review)),
};
