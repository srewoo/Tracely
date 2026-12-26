import { TracelyError, type CompanionRequest, type FixApplied } from '@tracely/shared';
import { runGit } from '../repo/git';
import { tryRepoLock } from '../repo/lock';
import { getRepo } from '../repo/registry';
import { getRun, saveRun } from '../store/runs';
import { checkApplies, withPatchFile } from './diff';
import { checkClean, checkPatchPaths, workingCopyOf } from './safety';
import { loadDraft } from './store';

async function recordApplied(runId: string, findingId: string, fixApplied: FixApplied): Promise<void> {
  // Read again: the run may have been reviewed while the patch was applied.
  const run = await getRun(runId);
  await saveRun({ ...run, findings: run.findings.map((f) => (f.id === findingId ? { ...f, fixApplied } : f)) });
}

/**
 * Writes the companion's stored draft into the user's working copy. Working-tree change only: no commit,
 * stage, stash or branch operation.
 */
export async function applyFix(input: CompanionRequest<'fix.apply'>): Promise<FixApplied> {
  const run = await getRun(input.runId);
  if (!run.findings.some((f) => f.id === input.findingId)) throw new TracelyError('BAD_REQUEST', 'Unknown finding.');
  return tryRepoLock(run.repoId, async () => {
    const repo = await getRepo(run.repoId);
    const root = await workingCopyOf(repo);
    const draft = await loadDraft(repo.repoId, input.runId, input.findingId);
    if (draft.id !== input.draftId) throw new TracelyError('BAD_REQUEST', 'The saved draft is newer than the one shown. Draft the fix again and review it.');
    await withPatchFile(draft.diff, async (patch) => {
      await checkPatchPaths(root, patch, draft.base.map((b) => b.file));
      await checkClean(root, draft.base);
      await checkApplies(root, patch);
      await runGit(['apply', '--whitespace=nowarn', '--', patch], { cwd: root });
    });
    const applied: FixApplied = { path: root, files: draft.base.map((b) => b.file), at: new Date().toISOString() };
    await recordApplied(input.runId, input.findingId, applied);
    return applied;
  });
}
