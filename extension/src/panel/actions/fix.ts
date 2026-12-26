import { FixAppliedSchema, FixDraftSchema, type FixApplied, type FixDraft, type RepoRecord } from '@tracely/shared';
import { companion } from '../api';
import { credentialFor, type ModelChoice } from '../settings-schema';
import { settings } from '../state';
import { reloadRun } from './runs';
import { modelFields } from './verify';

export function draftFix(repo: RepoRecord, runId: string, findingId: string, choice: ModelChoice): Promise<FixDraft> {
  return companion('fix.draft', { runId, findingId, model: choice.model, ...modelFields(repo, choice) }, FixDraftSchema, { apiKeyId: credentialFor(choice.provider, settings.value) });
}

/** Only called after the user saw the target folder and files and confirmed. Sends no patch text. */
export async function applyFix(runId: string, findingId: string, draftId: string): Promise<FixApplied> {
  const applied = await companion('fix.apply', { runId, findingId, draftId, confirmed: true }, FixAppliedSchema);
  await reloadRun(runId);
  return applied;
}
