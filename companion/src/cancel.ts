import { AsyncLocalStorage } from 'node:async_hooks';
import { TracelyError } from '@tracely/shared';

/**
 * The abort signal of the run the current async call chain belongs to. Model requests and long git
 * fetches read it, so cancelling a run stops its in-flight work without threading a signal through
 * every function in between.
 */
const store = new AsyncLocalStorage<AbortSignal>();

export function withSignal<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return store.run(signal, work);
}

export const currentSignal = (): AbortSignal | undefined => store.getStore();

export const isCancelled = (): boolean => store.getStore()?.aborted === true;

export function throwIfCancelled(): void {
  if (isCancelled()) throw new TracelyError('CANCELLED');
}

export const isCancelError = (err: unknown): boolean => err instanceof TracelyError && err.code === 'CANCELLED';

/** A request timeout combined with the current run's signal, when there is one. */
export function requestSignal(timeoutMs: number): AbortSignal {
  const run = currentSignal();
  const timeout = AbortSignal.timeout(timeoutMs);
  return run ? AbortSignal.any([timeout, run]) : timeout;
}

/** Waits `ms`, ending early (with CANCELLED) if the run is cancelled. */
export function sleep(ms: number): Promise<void> {
  const run = currentSignal();
  return new Promise((resolve, reject) => {
    if (run?.aborted) { reject(new TracelyError('CANCELLED')); return; }
    const onAbort = (): void => { clearTimeout(timer); reject(new TracelyError('CANCELLED')); };
    const timer = setTimeout(() => { run?.removeEventListener('abort', onAbort); resolve(); }, ms);
    run?.addEventListener('abort', onAbort, { once: true });
  });
}
