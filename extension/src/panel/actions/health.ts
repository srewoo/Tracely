import { EngineIdSchema } from '../../lib/engine-messages';
import { call, dropStopped, isWaiting, toErrorPayload } from '../api';
import { health, runs } from '../state';
import { reportError } from './errors';
import { loadRuns } from './runs';

const CHECK_MS = 15_000;

/** Asks which engine is running, starting one if none is. */
export async function checkHealth(): Promise<boolean> {
  try {
    const { engineId } = await call({ kind: 'health' }, EngineIdSchema);
    const before = health.value;
    health.value = { state: 'ok', engineId };
    dropStopped(engineId);
    // A new engine closes the runs the old one left open; show that.
    if (before.state === 'ok' && before.engineId !== engineId) void loadRuns().catch(reportError);
    return true;
  } catch (err) {
    const error = toErrorPayload(err);
    health.value = { state: 'error', code: error.code, message: error.message };
    dropStopped(null);
    return false;
  }
}

const isBusy = (): boolean => isWaiting() || runs.value.some((r) => r.status === 'running');

/** While something is in progress, notices if the engine doing it is gone. Returns a function that stops this. */
export function watchEngine(): () => void {
  const timer = setInterval(() => { if (isBusy()) void checkHealth(); }, CHECK_MS);
  return () => clearInterval(timer);
}
