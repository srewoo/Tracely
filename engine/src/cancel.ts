import { TracelyError } from '@tracely/shared';

/** Work that belongs to a run carries the run's signal, so cancelling it stops requests and downloads in flight. */
export interface Cancellable {
  readonly signal?: AbortSignal | undefined;
}

export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new TracelyError('CANCELLED');
}

export const isCancelError = (err: unknown): boolean => err instanceof TracelyError && err.code === 'CANCELLED';

/** A request timeout combined with the run's signal, when there is one. */
export function requestSignal(timeoutMs: number, signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

/** Waits `ms`, ending early (with CANCELLED) if the run is cancelled. */
export function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new TracelyError('CANCELLED')); return; }
    const onAbort = (): void => { clearTimeout(timer); reject(new TracelyError('CANCELLED')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
