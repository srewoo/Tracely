import { z } from 'zod';
import { RunSchema, RunStartedSchema, isLocalProvider, type RepoRecord, type Run, type RunContext } from '@tracely/shared';
import { PanelError, companion } from '../api';
import { credentialFor, gitTokenFor, providerRef, reviewChoice, reviewPayload, type ModelChoice } from '../settings-schema';
import { activeRepo, activeRunId, openFinding, runs, settings, tab } from '../state';
import { recordConsent, setDefaultModel } from './settings';

export async function loadRuns(): Promise<void> {
  const repo = activeRepo.value;
  runs.value = repo ? await companion('runs.list', { repoId: repo.repoId }, z.array(RunSchema)) : [];
  // Keep what the user is looking at; otherwise prefer the latest investigation over static checks.
  const current = activeRunId.value;
  if (current && runs.value.some((r) => r.runId === current)) return;
  activeRunId.value = (runs.value.find((r) => r.kind !== 'static') ?? runs.value[0])?.runId ?? null;
}

export function patchRun(runId: string, patch: Partial<Run>): void {
  runs.value = runs.value.map((r) => (r.runId === runId ? { ...r, ...patch } : r));
}

export async function reloadRun(runId: string): Promise<Run> {
  const run = await companion('runs.get', { runId }, RunSchema);
  runs.value = [run, ...runs.value.filter((r) => r.runId !== runId)].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return run;
}

export interface InvestigateInput {
  readonly repo: RepoRecord;
  readonly symptom: string;
  readonly choice: ModelChoice;
  readonly context?: RunContext;
  readonly includeLocalChanges?: boolean;
}

export async function startInvestigation(input: InvestigateInput): Promise<void> {
  const provider = providerRef(input.choice.provider, settings.value);
  const remote = !isLocalProvider(provider, input.choice.model);
  if (remote && settings.value.localOnly) throw new PanelError('REMOTE_NOT_ALLOWED', 'Local-only mode is on, so remote models are blocked.');
  // The sheet only submits a remote run after the user ticked consent for this repo and provider.
  if (remote) recordConsent(input.repo.repoId, input.choice.provider);
  const review = reviewChoice(input.choice, settings.value);
  const { reviewApiKeyId, ...reviewFields } = reviewPayload(review, settings.value);
  if (review && reviewFields.reviewModel?.allowRemote) {
    if (settings.value.localOnly) throw new PanelError('REMOTE_NOT_ALLOWED', 'Local-only mode is on, so the remote second-review model is blocked.');
    recordConsent(input.repo.repoId, review.provider);
  }
  const payload = {
    repoId: input.repo.repoId,
    symptom: input.symptom,
    model: input.choice.model,
    provider,
    ...(remote ? { allowRemote: true } : {}),
    ...(input.context ? { context: input.context } : {}),
    ...(input.includeLocalChanges ? { includeLocalChanges: true } : {}),
    maxRequestTokens: settings.value.analysis.maxRequestTokens,
    ...reviewFields,
  };
  const credentials = { tokenId: gitTokenFor(input.repo.url, settings.value), apiKeyId: credentialFor(input.choice.provider, settings.value), reviewApiKeyId };
  const { runId } = await companion('run.start', payload, RunStartedSchema, credentials);
  setDefaultModel(input.choice);
  activeRunId.value = runId;
  openFinding.value = null;
  tab.value = 'findings';
  await reloadRun(runId);
}

/** Asks the companion to stop a run. A scan keeps what its model review found so far. */
export async function cancelRun(runId: string): Promise<void> {
  await companion('run.cancel', { runId }, z.object({ cancelled: z.boolean() }));
}

export interface ReviewPatch {
  readonly verdict?: 'useful' | 'incorrect' | null;
  readonly reason?: 'wrong-trace' | 'intended-behavior' | 'already-handled' | null;
  readonly status?: 'open' | 'investigating' | 'fixed' | 'dismissed' | 'needs-review';
  readonly note?: string;
}

export async function reviewFinding(runId: string, findingId: string, review: ReviewPatch): Promise<void> {
  const run = await companion('finding.review', { runId, findingId, review }, RunSchema);
  runs.value = runs.value.map((r) => (r.runId === runId ? run : r));
}
