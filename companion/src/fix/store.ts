import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { FixDraftSchema, TracelyError } from '@tracely/shared';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { tracelyHome } from '../paths';

/** What the companion keeps of a draft: enough to apply exactly it, and nothing from the panel. */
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
  join(runDir(repoId, runId), `${createHash('sha256').update(findingId).digest('hex').slice(0, 32)}.json`);

export async function saveDraft(runId: string, findingId: string, draft: StoredDraft): Promise<void> {
  await mkdir(runDir(draft.repoId, runId), { recursive: true, mode: 0o700 });
  await writeJsonAtomic(draftPath(draft.repoId, runId, findingId), draft); // mode 0600
}

export async function loadDraft(repoId: string, runId: string, findingId: string): Promise<StoredDraft> {
  try {
    return StoredDraftSchema.parse(JSON.parse(await readFile(draftPath(repoId, runId, findingId), 'utf8')));
  } catch (err) {
    if (isNotFound(err)) throw new TracelyError('BAD_REQUEST', 'No drafted fix is saved for this finding. Draft it again.');
    throw err;
  }
}

export const removeRunDrafts = (repoId: string, runId: string): Promise<void> => rm(runDir(repoId, runId), { recursive: true, force: true });

export const removeRepoDrafts = (repoId: string): Promise<void> => rm(join(tracelyHome(), 'fixes', repoId), { recursive: true, force: true });
