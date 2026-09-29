import { RunStartedSchema, ScanEstimateSchema, TestDraftSchema, TestPlanSchema, TestResultSchema, isLocalProvider, type RepoRecord, type ScanScope, type TestDraft, type TestPlan, type TestResult } from '@tracely/shared';
import { PanelError, companion } from '../api';
import { credentialFor, gitTokenFor, providerRef, type ModelChoice } from '../settings-schema';
import { activeRunId, openFinding, settings, tab } from '../state';
import { reloadRun } from './runs';
import { hasConsent, recordConsent } from './settings';

function modelFields(repo: RepoRecord, choice: ModelChoice): { provider: ReturnType<typeof providerRef>; allowRemote?: true } {
  const provider = providerRef(choice.provider, settings.value);
  if (isLocalProvider(provider)) return { provider };
  if (settings.value.localOnly) throw new PanelError('REMOTE_NOT_ALLOWED', 'Local-only mode is on, so remote models are blocked.');
  if (!hasConsent(repo.repoId, choice.provider)) throw new PanelError('REMOTE_NOT_ALLOWED', 'Confirm sending code to this provider in an analysis first.');
  return { provider, allowRemote: true };
}

export function estimateScan(repo: RepoRecord, scope: ScanScope) {
  return companion('scan.estimate', { repoId: repo.repoId, scope }, ScanEstimateSchema, { tokenId: gitTokenFor(repo.url, settings.value) });
}

export async function startScan(repo: RepoRecord, scope: ScanScope, choice: ModelChoice | null): Promise<void> {
  if (choice && !isLocalProvider(providerRef(choice.provider, settings.value))) recordConsent(repo.repoId, choice.provider);
  const model = choice ? { name: choice.model, ...modelFields(repo, choice) } : undefined;
  const { runId } = await companion('scan.start', {
    repoId: repo.repoId, scope, maxMinutes: settings.value.analysis.maxMinutes, ...(model ? { model } : {}),
    maxRequestTokens: settings.value.analysis.maxRequestTokens, maxScanTokens: settings.value.analysis.maxScanTokens,
  }, RunStartedSchema, { tokenId: gitTokenFor(repo.url, settings.value), ...(choice ? { apiKeyId: credentialFor(choice.provider, settings.value) } : {}) });
  activeRunId.value = runId;
  openFinding.value = null;
  tab.value = 'findings';
  await reloadRun(runId);
}

export const planTest = (repo: RepoRecord, testFile: string): Promise<TestPlan> =>
  companion('tests.plan', { repoId: repo.repoId, testFile }, TestPlanSchema);

/** Only called after the user saw the exact command and working directory and confirmed. */
export async function runTest(repo: RepoRecord, testFile: string, link?: { runId: string; findingId: string }): Promise<TestResult> {
  const result = await companion('tests.run', { repoId: repo.repoId, testFile, confirmed: true, ...(link ?? {}) }, TestResultSchema);
  if (link) await reloadRun(link.runId);
  return result;
}

export function draftTest(repo: RepoRecord, runId: string, findingId: string, choice: ModelChoice): Promise<TestDraft> {
  return companion('tests.draft', { runId, findingId, model: choice.model, ...modelFields(repo, choice) }, TestDraftSchema, { apiKeyId: credentialFor(choice.provider, settings.value) });
}
