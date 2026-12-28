import { TracelyError, type EngineRequest, type FixDraft } from '@tracely/shared';
import { checkProvider } from '../investigate/model-pass';
import { sha256Hex } from '../platform/hash';
import { tryRepoLock } from '../repo/lock';
import { getRepo } from '../repo/registry';
import { getRun } from '../store/runs';
import { askForFix } from './ask';
import { fixContext, type FixContext } from './context';
import { applyToFiles, buildDiff, type FileChange } from './diff';
import { applyEdits, refuseRedacted, type Edit } from './edits';
import { saveDraft } from './store';
import { checkSyntax } from './syntax';

function changesFor(context: FixContext, edits: readonly Edit[]): FileChange[] {
  return [...new Set(edits.map((e) => e.file))].map((file) => {
    const before = context.contents.get(file);
    if (before === undefined) throw new TracelyError('MODEL_OUTPUT_INVALID', `The model's fix edits ${file}, which it was not shown.`);
    return { file, before, after: applyEdits(before, edits.filter((e) => e.file === file)) };
  });
}

/**
 * Asks the model for a minimal fix and turns its edits into a diff Tracely builds itself. Nothing in the
 * repository is written; the draft is kept with Tracely's own data for `fix.apply`.
 */
export async function draftFix(input: EngineRequest<'fix.draft'>): Promise<FixDraft> {
  checkProvider(input);
  const run = await getRun(input.runId);
  const repo = await getRepo(run.repoId);
  // The lock covers reading and checking, not the model call.
  const context = await tryRepoLock(repo.repoId, () => fixContext(run, repo, input.findingId));
  const answer = await askForFix(input, context.finding, context.sent, async ({ edits }) => checkSyntax(changesFor(context, edits)));
  refuseRedacted(answer.edits, context.sent);
  return tryRepoLock(repo.repoId, async () => {
    const { diff, base } = await buildDiff(repo.path, changesFor(context, answer.edits));
    await applyToFiles(repo.path, diff); // proves it still fits
    const draft: FixDraft = {
      id: sha256Hex(diff), diff, explanation: answer.explanation, files: base.map((b) => b.file), model: input.model, promptTokens: answer.promptTokens,
    };
    await saveDraft(run.runId, input.findingId, { ...draft, repoId: repo.repoId, base: [...base] });
    return draft;
  });
}
