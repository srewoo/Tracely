import {
  CompanionRequests, MIN_EXTENSION, TracelyError, VERSION, compareVersions,
} from '@tracely/shared';
import { defineHandler, type Handlers } from './host/dispatch';
import { startRun } from './investigate/run';
import { adapterFor } from './providers/index';
import { buildMap, cachedMap } from './analysis/map';
import { cancelRun } from './investigate/controller';
import { isRepoBusy, tryRepoLock, withRepoLock } from './repo/lock';
import { startScan } from './scan/scan';
import { draftTest } from './testing/draft';
import { applyFix } from './fix/apply';
import { draftFix } from './fix/draft';
import { planTest } from './testing/plan';
import { execPlan, linkResult } from './testing/run-test';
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
  hello: defineHandler(CompanionRequests.hello, async ({ extVersion }) => {
    if (compareVersions(extVersion, MIN_EXTENSION) < 0) {
      throw new TracelyError('VERSION_MISMATCH', `Extension ${extVersion} is older than ${MIN_EXTENSION}.`);
    }
    return { version: VERSION, minExt: MIN_EXTENSION };
  }),
  'repo.list': defineHandler(CompanionRequests['repo.list'], async () => loadRepos()),
  'repo.connect': defineHandler(CompanionRequests['repo.connect'], async (input) =>
    input.kind === 'folder' ? connectFolder(input.path) : connectClone(input)),
  'repo.status': defineHandler(CompanionRequests['repo.status'], async ({ repoId, token }) =>
    repoStatus(await getRepo(repoId), token)),
  'repo.refresh': defineHandler(CompanionRequests['repo.refresh'], async ({ repoId, token }) => tryRepoLock(repoId, async () => {
    const repo = await getRepo(repoId);
    await refreshClone(repo, token);
    return repoStatus(repo, token);
  })),
  'repo.delete': defineHandler(CompanionRequests['repo.delete'], async ({ repoId }) => tryRepoLock(repoId, async () => {
    await deleteRepo(await getRepo(repoId));
    return {};
  })),
  'provider.models': defineHandler(CompanionRequests['provider.models'], async ({ provider, apiKey }) =>
    adapterFor(provider.kind).listModels(provider, apiKey)),
  'provider.check': defineHandler(CompanionRequests['provider.check'], async ({ provider, model, apiKey }) => {
    await adapterFor(provider.kind).checkModel(provider, model, apiKey);
    return { reachable: true };
  }),
  'repo.deepen': defineHandler(CompanionRequests['repo.deepen'], async ({ repoId, token }) => tryRepoLock(repoId, async () => {
    const repo = await getRepo(repoId);
    await deepen(repo, token);
    return repoStatus(repo, token);
  })),
  'repo.link': defineHandler(CompanionRequests['repo.link'], async ({ repoId, path }) => tryRepoLock(repoId, async () => linkWorkingCopy(await getRepo(repoId), path))),
  'repo.cleanup': defineHandler(CompanionRequests['repo.cleanup'], async ({ olderThanDays, dryRun }) => cleanupClones(olderThanDays, dryRun)),
  'repo.map': defineHandler(CompanionRequests['repo.map'], async ({ repoId, token, force }) => {
    // While an analysis holds the clone, show the last map rather than wait behind it.
    if (isRepoBusy(repoId) && !force) {
      const cached = await cachedMap(repoId);
      if (cached) return cached;
    }
    return withRepoLock(repoId, async () => {
      const repo = await getRepo(repoId);
      await ensureClone(repo, token);
      return buildMap(repo, force === true);
    });
  }),
  'scan.estimate': defineHandler(CompanionRequests['scan.estimate'], async ({ repoId, scope, token, reviewedBy }) => tryRepoLock(repoId, async () => {
    const repo = await getRepo(repoId);
    await ensureClone(repo, token);
    return estimateScope(repo, scope, token, reviewedBy);
  })),
  'scan.start': defineHandler(CompanionRequests['scan.start'], async (input, emit) => startScan(input, emit)),
  'tests.plan': defineHandler(CompanionRequests['tests.plan'], async ({ repoId, testFile }) => planTest((await getRepo(repoId)).path, testFile)),
  'tests.run': defineHandler(CompanionRequests['tests.run'], async ({ repoId, testFile, runId, findingId, allowNetwork }) => {
    const repo = await getRepo(repoId);
    const plan = await planTest(repo.path, testFile);
    const result = await execPlan(plan, { repoRoot: repo.path, allowNetwork });
    if (runId && findingId) await linkResult(runId, findingId, testFile, result);
    return result;
  }),
  'tests.draft': defineHandler(CompanionRequests['tests.draft'], async (input) => draftTest(input)),
  'fix.draft': defineHandler(CompanionRequests['fix.draft'], async (input) => draftFix(input)),
  'fix.apply': defineHandler(CompanionRequests['fix.apply'], async (input) => applyFix(input)),
  'git.check': defineHandler(CompanionRequests['git.check'], async (input) => checkGitToken(input)),
  'jira.check': defineHandler(CompanionRequests['jira.check'], async (auth) => checkJira(auth)),
  'jira.create': defineHandler(CompanionRequests['jira.create'], async ({ projectKey, issueType, summary, description, ...auth }) => (
    createJiraIssue(auth, { projectKey, issueType, summary, description })
  )),
  'run.start': defineHandler(CompanionRequests['run.start'], async (input, emit) => startRun(input, emit)),
  'run.cancel': defineHandler(CompanionRequests['run.cancel'], async ({ runId }) => cancelRun(runId)),
  'quality.summary': defineHandler(CompanionRequests['quality.summary'], async ({ repoId }) => {
    const verdicts = (await loadVerdicts()).filter((v) => repoId === undefined || v.repoId === repoId);
    return qualityStats(await runsFor(repoId), verdicts);
  }),
  'runs.list': defineHandler(CompanionRequests['runs.list'], async ({ repoId }) => listRuns(repoId)),
  'runs.get': defineHandler(CompanionRequests['runs.get'], async ({ runId }) => {
    const run = await getRun(runId);
    const repo = await getRepo(run.repoId).catch(() => null);
    return redactRun(repo && run.status === 'done' ? await reanchorRun(run, repo.path) : run);
  }),
  'finding.review': defineHandler(CompanionRequests['finding.review'], async ({ runId, findingId, review }) => reviewFinding(runId, findingId, review)),
};
