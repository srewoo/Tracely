import { TracelyError } from '@tracely/shared';
import { currentSignal } from '../cancel';

/**
 * One holder per repository at a time. Runs and scans queue behind each other, because they share the
 * managed clone (an investigation with local changes patches it, a refresh resets it). Quick
 * maintenance requests fail fast with REPO_BUSY instead of waiting behind a long scan.
 */
const tails = new Map<string, Promise<void>>();
const waiting = new Map<string, number>();

export const isRepoBusy = (repoId: string): boolean => (waiting.get(repoId) ?? 0) > 0;

function untilAborted(signal: AbortSignal | undefined): Promise<never> | null {
  if (!signal) return null;
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new TracelyError('CANCELLED'));
    else signal.addEventListener('abort', () => reject(new TracelyError('CANCELLED')), { once: true });
  });
}

/** Runs `work` once every earlier holder of this repository has finished. Cancelling while queued stops waiting. */
export async function withRepoLock<T>(repoId: string, work: () => Promise<T>): Promise<T> {
  const previous = tails.get(repoId) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  // The chain waits for `previous` even if this caller gives up early, so order is never broken.
  const tail = previous.then(() => mine);
  tails.set(repoId, tail);
  waiting.set(repoId, (waiting.get(repoId) ?? 0) + 1);
  try {
    const abort = untilAborted(currentSignal());
    await (abort ? Promise.race([previous, abort]) : previous);
    return await work();
  } finally {
    release();
    const left = (waiting.get(repoId) ?? 1) - 1;
    if (left > 0) waiting.set(repoId, left);
    else waiting.delete(repoId);
    if (tails.get(repoId) === tail) tails.delete(repoId);
  }
}

/** Like withRepoLock, but refuses at once when the repository is in use. */
export async function tryRepoLock<T>(repoId: string, work: () => Promise<T>): Promise<T> {
  if (isRepoBusy(repoId)) throw new TracelyError('REPO_BUSY');
  return withRepoLock(repoId, work);
}
