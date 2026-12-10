import { TracelyError } from '@tracely/shared';
import { currentSignal } from '../cancel';

/**
 * One holder per repository at a time. Runs and scans queue behind each other, because they share the
 * managed clone (an investigation with local changes patches it, a refresh resets it). Quick
 * requests fail fast with REPO_BUSY instead of waiting behind a long run, but queue behind other
 * short tasks (an estimate, a map build), which finish soon and are not "another analysis".
 */
export type RepoHolder = 'run' | 'task';

const tails = new Map<string, Promise<void>>();
const waiting = new Map<string, number>();
const runs = new Map<string, number>();

const bump = (counts: Map<string, number>, repoId: string, by: 1 | -1): void => {
  const next = (counts.get(repoId) ?? 0) + by;
  if (next > 0) counts.set(repoId, next);
  else counts.delete(repoId);
};

/** Anything holds or waits for this repository. */
export const isRepoBusy = (repoId: string): boolean => (waiting.get(repoId) ?? 0) > 0;
/** An investigation or scan holds or waits for this repository. */
export const isRepoRunning = (repoId: string): boolean => (runs.get(repoId) ?? 0) > 0;

function untilAborted(signal: AbortSignal | undefined): Promise<never> | null {
  if (!signal) return null;
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new TracelyError('CANCELLED'));
    else signal.addEventListener('abort', () => reject(new TracelyError('CANCELLED')), { once: true });
  });
}

/** Runs `work` once every earlier holder of this repository has finished. Cancelling while queued stops waiting. */
export async function withRepoLock<T>(repoId: string, work: () => Promise<T>, holder: RepoHolder = 'task'): Promise<T> {
  const previous = tails.get(repoId) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  // The chain waits for `previous` even if this caller gives up early, so order is never broken.
  const tail = previous.then(() => mine);
  tails.set(repoId, tail);
  bump(waiting, repoId, 1);
  if (holder === 'run') bump(runs, repoId, 1);
  try {
    const abort = untilAborted(currentSignal());
    await (abort ? Promise.race([previous, abort]) : previous);
    return await work();
  } finally {
    release();
    bump(waiting, repoId, -1);
    if (holder === 'run') bump(runs, repoId, -1);
    if (tails.get(repoId) === tail) tails.delete(repoId);
  }
}

/** Like withRepoLock, but refuses at once while a run holds or waits for the repository. */
export async function tryRepoLock<T>(repoId: string, work: () => Promise<T>): Promise<T> {
  if (isRepoRunning(repoId)) throw new TracelyError('REPO_BUSY');
  return withRepoLock(repoId, work);
}
