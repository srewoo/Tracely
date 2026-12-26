import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ReviewSchema, RunSchema, TracelyError, type Review, type Run } from '@tracely/shared';
import { removeRunDrafts } from '../fix/store';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { paths, tracelyHome } from '../paths';
import { fingerprintOf, isRejectedReview } from './lifecycle';
import { setSuppressed } from './suppressions';
import { recordVerdict } from './verdicts';

const RUN_ID = /^[\w-]{1,64}$/;

function runPath(runId: string): string {
  if (!RUN_ID.test(runId)) throw new TracelyError('BAD_REQUEST', 'Invalid run id.');
  return join(paths.runs(), `${runId}.json`);
}

export async function saveRun(run: Run): Promise<void> {
  const path = runPath(run.runId);
  await writeJsonAtomic(path, run);
  // Our own write is cached as written, so two saves within one millisecond can't leave a stale copy.
  const { mtimeMs, size } = await stat(path);
  if (cacheDir === paths.runs()) cache.set(`${run.runId}.json`, { mtimeMs, size, run });
}

export async function getRun(runId: string): Promise<Run> {
  try {
    return RunSchema.parse(JSON.parse(await readFile(runPath(runId), 'utf8')));
  } catch (err) {
    if (isNotFound(err)) throw new TracelyError('BAD_REQUEST', 'Unknown analysis run.');
    throw err;
  }
}

/**
 * Parsed runs by file name, with the modification time they were read at. Listing then reads only files
 * that changed since, which stays correct when two companion processes (two Chrome profiles) share
 * ~/.tracely, without re-parsing every run on every call.
 */
const cache = new Map<string, { readonly mtimeMs: number; readonly size: number; readonly run: Run | null }>();
let cacheDir = '';

async function readRunFile(name: string): Promise<Run | null> {
  const path = join(paths.runs(), name);
  let mtimeMs: number;
  let size: number;
  try {
    ({ mtimeMs, size } = await stat(path));
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  const hit = cache.get(name);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.run;
  let run: Run | null;
  try {
    run = RunSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (err) {
    log('warn', `skipping unreadable run file ${name}`, err);
    run = null;
  }
  cache.set(name, { mtimeMs, size, run });
  return run;
}

async function allRuns(): Promise<Run[]> {
  let names: string[];
  try {
    names = await readdir(paths.runs());
  } catch (err) {
    if (isNotFound(err)) return [];
    throw err;
  }
  // Tests switch TRACELY_HOME between cases; a different directory is a different cache.
  if (cacheDir !== paths.runs()) { cache.clear(); cacheDir = paths.runs(); }
  const present = new Set(names);
  for (const name of cache.keys()) if (!present.has(name)) cache.delete(name);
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
  // Remembered beyond this run's lifetime: later runs keep it hidden even after this run is pruned.
  const reviewed = findings.find((f) => f.id === findingId);
  if (reviewed) {
    const r = reviewed.review;
    // Kept apart from the run, so the quality view keeps this verdict after the run is pruned.
    await recordVerdict(updated, reviewed, reviewed.fingerprint ?? fingerprintOf(reviewed));
    await setSuppressed(run.repoId, reviewed.fingerprint ?? fingerprintOf(reviewed), isRejectedReview(r) ? {
      title: reviewed.title.slice(0, 300), file: reviewed.evidence[0]?.file ?? '',
      reason: r?.verdict === 'incorrect' ? (r.reason ?? 'incorrect') : 'dismissed', note: r?.note ?? '',
    } : null);
  }
  return updated;
}

/** Runs kept per repository, and the age after which a run is removed regardless. */
export const KEEP_RUNS = 50;
const MAX_AGE_DAYS = 180;

/**
 * Removes a repository's oldest finished runs beyond KEEP_RUNS, and any older than 180 days. Running
 * runs, and the static run the code map points at, are always kept. Dismissals survive in the
 * repository's suppression list.
 */
export async function pruneRuns(repoId: string, keep = KEEP_RUNS, now = Date.now()): Promise<number> {
  const runs = (await allRuns()).filter((r) => r.repoId === repoId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const pinned = await mapStaticRunId(repoId);
  const cutoff = now - MAX_AGE_DAYS * 86_400_000;
  const doomed = runs.filter((r, i) => r.status !== 'running' && r.runId !== pinned && (i >= keep || Date.parse(r.startedAt) < cutoff));
  for (const r of doomed) {
    await rm(runPath(r.runId), { force: true });
    await removeRunDrafts(repoId, r.runId);
  }
  return doomed.length;
}

/** Every kept run, optionally for one repository (the quality view's input). */
export async function runsFor(repoId?: string): Promise<Run[]> {
  return (await allRuns()).filter((r) => repoId === undefined || r.repoId === repoId);
}

/** Prunes every repository's runs, including those of repositories no longer connected. Run at startup. */
export async function pruneAllRuns(): Promise<number> {
  let removed = 0;
  for (const repoId of new Set((await allRuns()).map((r) => r.repoId))) removed += await pruneRuns(repoId);
  return removed;
}

async function mapStaticRunId(repoId: string): Promise<string | null> {
  try {
    const map: unknown = JSON.parse(await readFile(join(tracelyHome(), 'maps', `${repoId}.json`), 'utf8'));
    const id = typeof map === 'object' && map !== null && 'staticRunId' in map ? map.staticRunId : null;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
