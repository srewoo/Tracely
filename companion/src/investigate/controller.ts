import { randomBytes } from 'node:crypto';
import { RECOVERY, TracelyError, type ErrorPayload, type Run, type Stage } from '@tracely/shared';
import type { Emitter } from '../host/dispatch';
import { log } from '../log';
import { applyLifecycle } from '../store/lifecycle';
import { listRuns, saveRun } from '../store/runs';

export const now = (): string => new Date().toISOString();
export const newRunId = (prefix = 'r'): string => `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;

export interface RunControl {
  readonly current: () => Run;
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
  const ctl: RunControl = {
    current: () => state,
    stage: async (next, filesScanned) => {
      await update({ stage: next, ...(filesScanned === undefined ? {} : { filesScanned }) });
      emit('run.progress', state.runId, { runId: state.runId, stage: state.stage, filesScanned: state.filesScanned });
    },
  };
  try {
    const result = await work(ctl);
    const history = (await listRuns(state.repoId)).filter((r) => r.runId !== state.runId && (r.kind ?? 'investigate') === (state.kind ?? 'investigate'));
    const lifecycle = applyLifecycle(result.findings ?? [], history);
    await update({ ...result, status: 'done', stage: 'ready', findings: lifecycle.findings, resolved: lifecycle.resolved, finishedAt: now() });
    emit('run.done', state.runId, { runId: state.runId });
  } catch (err) {
    const error = toErrorPayload(err);
    await update({ status: 'error', error, finishedAt: now() }).catch((saveErr: unknown) => log('error', 'could not save the failed run', saveErr));
    emit('run.error', state.runId, { runId: state.runId, error });
  }
}
