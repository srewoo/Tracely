import { RunStartedSchema, ScanEstimateSchema, TestDraftSchema, isLocalProvider, type RepoRecord, type ScanChecks, type ScanScope, type TestDraft } from '@tracely/shared';
import { PanelError, engine } from '../api';
import { credentialFor, gitTokenFor, providerRef, reviewChoice, reviewPayload, type ModelChoice } from '../settings-schema';
import { activeRunId, openFinding, settings, tab } from '../state';
import { reloadRun } from './runs';
import { hasConsent, recordConsent } from './settings';

export function modelFields(repo: RepoRecord, choice: ModelChoice): { provider: ReturnType<typeof providerRef>; allowRemote?: true } {
  const provider = providerRef(choice.provider, settings.value);
  if (isLocalProvider(provider, choice.model)) return { provider };
  if (settings.value.localOnly) throw new PanelError('REMOTE_NOT_ALLOWED', 'Local-only mode is on, so remote models are blocked.');
  if (!hasConsent(repo.repoId, choice.provider)) throw new PanelError('REMOTE_NOT_ALLOWED', 'Confirm sending code to this provider in an analysis first.');
  return { provider, allowRemote: true };
}

/** With a model choice, the estimate also counts files that model (and the second-review model) already reviewed, unchanged since. */
export function estimateScan(repo: RepoRecord, scope: ScanScope, choice: ModelChoice | null = null) {
  const review = choice ? reviewChoice(choice, settings.value) : null;
  const reviewedBy = choice ? { reviewedBy: { model: choice.model, ...(review ? { reviewModel: review.model } : {}) } } : {};
  return engine('scan.estimate', { repoId: repo.repoId, scope, ...reviewedBy }, ScanEstimateSchema, { tokenId: gitTokenFor(repo.url, settings.value) });
}

export interface ScanOptions {
  readonly checks?: ScanChecks;
  /** Skip files the model already reviewed and that have not changed, reusing that review's findings. */
  readonly reuse?: boolean;
}

export async function startScan(repo: RepoRecord, scope: ScanScope, choice: ModelChoice | null, options: ScanOptions = {}): Promise<void> {
  if (options.checks?.dependencies && settings.value.localOnly) throw new PanelError('REMOTE_NOT_ALLOWED', 'Local-only mode is on, so the online dependency check is blocked.');
  if (choice && !isLocalProvider(providerRef(choice.provider, settings.value), choice.model)) recordConsent(repo.repoId, choice.provider);
  const model = choice ? { name: choice.model, ...modelFields(repo, choice) } : undefined;
  const review = reviewChoice(choice, settings.value);
  if (review && !isLocalProvider(providerRef(review.provider, settings.value), review.model)) {
    if (settings.value.localOnly) throw new PanelError('REMOTE_NOT_ALLOWED', 'Local-only mode is on, so the remote second-review model is blocked.');
    recordConsent(repo.repoId, review.provider);
  }
  const { reviewApiKeyId, ...reviewFields } = reviewPayload(review, settings.value);
  const { runId } = await engine('scan.start', {
    repoId: repo.repoId, scope, maxMinutes: settings.value.analysis.maxMinutes, ...(model ? { model, ...reviewFields } : {}),
    maxRequestTokens: settings.value.analysis.maxRequestTokens, maxScanTokens: settings.value.analysis.maxScanTokens,
    ...(options.checks ? { checks: options.checks } : {}), ...(options.reuse && model ? { reuse: true } : {}),
  }, RunStartedSchema, { tokenId: gitTokenFor(repo.url, settings.value), ...(choice ? { apiKeyId: credentialFor(choice.provider, settings.value), reviewApiKeyId } : {}) });
  activeRunId.value = runId;
  openFinding.value = null;
  tab.value = 'findings';
  await reloadRun(runId);
}

export function draftTest(repo: RepoRecord, runId: string, findingId: string, choice: ModelChoice): Promise<TestDraft> {
  return engine('tests.draft', { runId, findingId, model: choice.model, ...modelFields(repo, choice) }, TestDraftSchema, { apiKeyId: credentialFor(choice.provider, settings.value) });
}
