import { TracelyError, type EngineRequest, type FixApplied } from '@tracely/shared';
import { writeFile } from '../platform/fs';
import { join } from '../platform/path';
import { tryRepoLock } from '../repo/lock';
import { getRepo } from '../repo/registry';
import { getRun, saveRun } from '../store/runs';
import { applyToFiles } from './diff';
import { checkClean, checkPatchPaths, workingCopyOf } from './safety';
import { loadDraft } from './store';

async function recordApplied(runId: string, findingId: string, fixApplied: FixApplied): Promise<void> {
  // Read again: the run may have been reviewed while the patch was applied.
  const run = await getRun(runId);
  await saveRun({ ...run, findings: run.findings.map((f) => (f.id === findingId ? { ...f, fixApplied } : f)) });
}

/**
 * Writes Tracely's stored draft into the user's working copy. Working-tree change only: no commit,
 * stage, stash or branch operation.
 */
export async function applyFix(input: EngineRequest<'fix.apply'>): Promise<FixApplied> {
  const run = await getRun(input.runId);
  if (!run.findings.some((f) => f.id === input.findingId)) throw new TracelyError('BAD_REQUEST', 'Unknown finding.');
  return tryRepoLock(run.repoId, async () => {
    const repo = await getRepo(run.repoId);
    const root = await workingCopyOf(repo);
    const draft = await loadDraft(repo.repoId, input.runId, input.findingId);
    if (draft.id !== input.draftId) throw new TracelyError('BAD_REQUEST', 'The saved draft is newer than the one shown. Draft the fix again and review it.');
    await checkPatchPaths(root, draft.diff, draft.base.map((b) => b.file));
    await checkClean(root, draft.base);
    // Every file's new content is worked out before the first one is written.
    for (const [file, content] of await applyToFiles(root, draft.diff)) await writeFile(join(root, file), content);
    const applied: FixApplied = { path: root, files: draft.base.map((b) => b.file), at: new Date().toISOString() };
    await recordApplied(input.runId, input.findingId, applied);
    return applied;
  });
}
