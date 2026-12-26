import { createHash } from 'node:crypto';
import type { CompanionRequest, FixDraft } from '@tracely/shared';
import { checkProvider } from '../investigate/model-pass';
import { tryRepoLock } from '../repo/lock';
import { getRepo } from '../repo/registry';
import { getRun } from '../store/runs';
import { askForFix } from './ask';
import { fixContext, type FixContext } from './context';
import { buildDiff, checkApplies, withPatchFile, type FileChange } from './diff';
import { applyEdits, refuseRedacted, type Edit } from './edits';
import { saveDraft } from './store';
import { checkSyntax } from './syntax';

function changesFor(context: FixContext, edits: readonly Edit[]): FileChange[] {
  return [...new Set(edits.map((e) => e.file))].map((file) => {
    const before = context.contents.get(file) ?? '';
    return { file, before, after: applyEdits(before, edits.filter((e) => e.file === file)) };
  });
}

/**
 * Asks the model for a minimal fix and turns its edits into a diff Tracely builds itself. Nothing in the
 * repository is written; the draft is kept under the Tracely home for `fix.apply`.
 */
export async function draftFix(input: CompanionRequest<'fix.draft'>): Promise<FixDraft> {
  checkProvider(input);
  const run = await getRun(input.runId);
  const repo = await getRepo(run.repoId);
  // The lock covers reading and checking, not the model call.
  const context = await tryRepoLock(repo.repoId, () => fixContext(run, repo, input.findingId));
  const answer = await askForFix(input, context.finding, context.sent, async ({ edits }) => checkSyntax(changesFor(context, edits)));
  refuseRedacted(answer.edits, context.sent);
  return tryRepoLock(repo.repoId, async () => {
    const { diff, base } = await buildDiff(repo.path, changesFor(context, answer.edits));
    await withPatchFile(diff, (patch) => checkApplies(repo.path, patch));
    const draft: FixDraft = {
      id: createHash('sha256').update(diff).digest('hex'), diff, explanation: answer.explanation,
      files: base.map((b) => b.file), model: input.model, promptTokens: answer.promptTokens,
    };
    await saveDraft(run.runId, input.findingId, { ...draft, repoId: repo.repoId, base: [...base] });
    return draft;
  });
}
