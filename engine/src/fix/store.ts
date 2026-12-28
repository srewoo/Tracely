import { readText, remove } from '../platform/fs';
import { sha256Hex } from '../platform/hash';
import { join } from '../platform/path';
import { z } from 'zod';
import { FixDraftSchema, TracelyError } from '@tracely/shared';
import { isNotFound, writeJson } from '../fsutil';
import { tracelyHome } from '../paths';

/** What Tracely keeps of a draft: enough to apply exactly it, and nothing from the panel. */
export const StoredDraftSchema = FixDraftSchema.extend({
  repoId: z.string().regex(/^[a-f0-9]{12}$/),
  /** Git blob id of each file's content the patch was built on. */
  base: z.array(z.object({ file: z.string(), blob: z.string().regex(/^[a-f0-9]{40,64}$/) })).min(1),
}).strict();
export type StoredDraft = z.infer<typeof StoredDraftSchema>;

const RUN_ID = /^[\w-]{1,64}$/;

function runDir(repoId: string, runId: string): string {
  if (!RUN_ID.test(repoId) || !RUN_ID.test(runId)) throw new TracelyError('BAD_REQUEST', 'Invalid run id.');
  return join(tracelyHome(), 'fixes', repoId, runId);
}

// Finding ids come from stored runs but are not path-safe by contract, so the file name is a hash.
const draftPath = (repoId: string, runId: string, findingId: string): string =>
  join(runDir(repoId, runId), `${sha256Hex(findingId).slice(0, 32)}.json`);

export async function saveDraft(runId: string, findingId: string, draft: StoredDraft): Promise<void> {
  await writeJson(draftPath(draft.repoId, runId, findingId), draft);
}

export async function loadDraft(repoId: string, runId: string, findingId: string): Promise<StoredDraft> {
  try {
    return StoredDraftSchema.parse(JSON.parse(await readText(draftPath(repoId, runId, findingId))));
  } catch (err) {
    if (isNotFound(err)) throw new TracelyError('BAD_REQUEST', 'No drafted fix is saved for this finding. Draft it again.');
    throw err;
  }
}

export const removeRunDrafts = (repoId: string, runId: string): Promise<void> => remove(runDir(repoId, runId));

export const removeRepoDrafts = (repoId: string): Promise<void> => remove(join(tracelyHome(), 'fixes', repoId));
