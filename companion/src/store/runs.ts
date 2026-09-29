import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ReviewSchema, RunSchema, TracelyError, type Review, type Run } from '@tracely/shared';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { paths } from '../paths';

const RUN_ID = /^[\w-]{1,64}$/;

function runPath(runId: string): string {
  if (!RUN_ID.test(runId)) throw new TracelyError('BAD_REQUEST', 'Invalid run id.');
  return join(paths.runs(), `${runId}.json`);
}

export async function saveRun(run: Run): Promise<void> {
  await writeJsonAtomic(runPath(run.runId), run);
}

export async function getRun(runId: string): Promise<Run> {
  try {
    return RunSchema.parse(JSON.parse(await readFile(runPath(runId), 'utf8')));
  } catch (err) {
    if (isNotFound(err)) throw new TracelyError('BAD_REQUEST', 'Unknown analysis run.');
    throw err;
  }
}

async function readRunFile(name: string): Promise<Run | null> {
  try {
    return RunSchema.parse(JSON.parse(await readFile(join(paths.runs(), name), 'utf8')));
  } catch (err) {
    log('warn', `skipping unreadable run file ${name}`, err);
    return null;
  }
}

// ponytail: reads every run file on each call. Add an index once people keep hundreds of runs.
async function allRuns(): Promise<Run[]> {
  let names: string[];
  try {
    names = await readdir(paths.runs());
  } catch (err) {
    if (isNotFound(err)) return [];
    throw err;
  }
  const runs = await Promise.all(names.filter((n) => n.endsWith('.json')).map(readRunFile));
  return runs.filter((r): r is Run => r !== null);
}

export async function listRuns(repoId: string, limit = 20): Promise<Run[]> {
  return (await allRuns())
    .filter((r) => r.repoId === repoId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit);
}

export async function markInterruptedRuns(): Promise<void> {
  for (const run of await allRuns()) {
    if (run.status !== 'running') continue;
    await saveRun({
      ...run,
      status: 'error',
      error: { code: 'INTERNAL', message: 'Interrupted because Tracely Service restarted.' },
      finishedAt: new Date().toISOString(),
    });
  }
}

export interface ReviewPatch {
  readonly verdict?: 'useful' | 'incorrect' | null;
  readonly reason?: 'wrong-trace' | 'intended-behavior' | 'already-handled' | null;
  readonly status?: Review['status'];
  readonly note?: string;
}

/** Records the user's review of one finding. `null` clears a verdict or reason. */
export async function reviewFinding(runId: string, findingId: string, patch: ReviewPatch): Promise<Run> {
  const run = await getRun(runId);
  if (!run.findings.some((f) => f.id === findingId)) throw new TracelyError('BAD_REQUEST', 'Unknown finding.');
  const findings = run.findings.map((f) => {
    if (f.id !== findingId) return f;
    const merged: Record<string, unknown> = { status: 'open', ...f.review, updatedAt: new Date().toISOString() };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete merged[key];
      else if (value !== undefined) merged[key] = value;
    }
    if (merged.verdict !== 'incorrect') delete merged.reason;
    return { ...f, review: ReviewSchema.parse(merged) };
  });
  const updated = { ...run, findings };
  await saveRun(updated);
  return updated;
}
