import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { tracelyHome } from '../paths';

/**
 * Fingerprints of findings the user dismissed or marked incorrect, per repository. Kept apart from run
 * history so a dismissal is remembered for good, not only while the run it was made on is still kept.
 */
const SuppressionsSchema = z.object({ fingerprints: z.array(z.string()) });

const pathFor = (repoId: string): string => {
  if (!/^[a-f0-9]{12}$/.test(repoId)) throw new Error('invalid repository id');
  return join(tracelyHome(), 'suppressions', `${repoId}.json`);
};

export async function loadSuppressions(repoId: string): Promise<Set<string>> {
  try {
    return new Set(SuppressionsSchema.parse(JSON.parse(await readFile(pathFor(repoId), 'utf8'))).fingerprints);
  } catch (err) {
    if (!isNotFound(err)) log('warn', 'discarding unreadable suppression list', err);
    return new Set();
  }
}

/** Adds or removes one fingerprint. */
export async function setSuppressed(repoId: string, fingerprint: string, suppressed: boolean): Promise<void> {
  const current = await loadSuppressions(repoId);
  if (current.has(fingerprint) === suppressed) return;
  if (suppressed) current.add(fingerprint);
  else current.delete(fingerprint);
  await writeJsonAtomic(pathFor(repoId), { fingerprints: [...current].sort() });
}
