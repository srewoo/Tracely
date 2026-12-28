import { RECOVERY, TracelyError, type ErrorPayload, type Run, type Stage } from '@tracely/shared';
import { throwIfCancelled } from '../cancel';
import type { Emitter } from '../host/dispatch';
import { log } from '../log';
import { randomHex } from '../platform/hash';
import { applyLifecycle } from '../store/lifecycle';
import { withRepoLock } from '../repo/lock';
import { scanOutcome } from '../scan/outcome';
import { dismissalFor, loadRepoConfig } from '../repo/config';
import { getRepo } from '../repo/registry';
import { listRuns, pruneRuns, saveRun } from '../store/runs';
import { loadSuppressions } from '../store/suppressions';

export const now = (): string => new Date().toISOString();
export const newRunId = (prefix = 'r'): string => `${prefix}-${Date.now().toString(36)}-${randomHex(4)}`;

/** Abort controllers of runs in progress, so `run.cancel` can stop them. */
const active = new Map<string, AbortController>();

/** Cancels a run in progress. Returns false when it already finished (or never existed). */
export function cancelRun(runId: string): { cancelled: boolean } {
  const controller = active.get(runId);
  if (!controller) return { cancelled: false };
  controller.abort();
  return { cancelled: true };
}

export interface RunControl {
  readonly current: () => Run;
  /** Aborted when the user cancels the run. */
  readonly signal: AbortSignal;
  stage(next: Stage, filesScanned?: number): Promise<void>;
}

function toErrorPayload(err: unknown): ErrorPayload {
  if (err instanceof TracelyError) return { code: err.code, message: err.message };
  log('error', 'analysis run failed', err);
  return { code: 'INTERNAL', message: RECOVERY.INTERNAL.message };
}

/**
 * Drives one run: persists every stage, emits progress, applies the cross-run lifecycle to the
 * findings `work` returns, and turns any failure into a saved, reported error.
 */
export async function execute(run: Run, emit: Emitter, work: (ctl: RunControl) => Promise<Partial<Run>>): Promise<void> {
  let state = run;
  const update = async (patch: Partial<Run>): Promise<void> => {
    state = { ...state, ...patch };
    await saveRun(state);
  };
  const controller = new AbortController();
  const ctl: RunControl = {
    current: () => state,
    signal: controller.signal,
    stage: async (next, filesScanned) => {
      throwIfCancelled(controller.signal);
      await update({ stage: next, ...(filesScanned === undefined ? {} : { filesScanned }) });
      emit('run.progress', state.runId, { runId: state.runId, stage: state.stage, filesScanned: state.filesScanned });
    },
  };
  active.set(run.runId, controller);
  try {
    // Runs on one repository share its clone, so they take turns; the run shows "queued" meanwhile.
    const result = await withRepoLock(run.repoId, () => work(ctl), 'run', controller.signal);
    const history = (await listRuns(state.repoId)).filter((r) => r.runId !== state.runId && (r.kind ?? 'investigate') === (state.kind ?? 'investigate'));
    const repoPath = (await getRepo(state.repoId).catch(() => null))?.path;
    const team = repoPath ? (await loadRepoConfig(repoPath)).config : null;
    const lifecycle = applyLifecycle(result.findings ?? [], history, await loadSuppressions(state.repoId), (f) => (team ? dismissalFor(team, f) !== undefined : false));
    const scan = result.scan ? { scan: { ...result.scan, outcome: scanOutcome(result.scan, result.provenance, lifecycle.findings) } } : {};
    await update({ ...result, ...scan, status: 'done', stage: 'ready', findings: lifecycle.findings, resolved: lifecycle.resolved, finishedAt: now() });
    emit('run.done', state.runId, { runId: state.runId });
    await pruneRuns(state.repoId).catch((err: unknown) => log('warn', 'could not prune old runs', err));
  } catch (err) {
    const error = toErrorPayload(err);
    await update({ status: 'error', error, finishedAt: now() }).catch((saveErr: unknown) => log('error', 'could not save the failed run', saveErr));
    emit('run.error', state.runId, { runId: state.runId, error });
  } finally {
    active.delete(run.runId);
  }
}
