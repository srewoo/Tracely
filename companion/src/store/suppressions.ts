import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { tracelyHome } from '../paths';

/**
 * Findings the user dismissed or marked incorrect, per repository. Kept apart from run history so a
 * dismissal is remembered for good, not only while the run it was made on is still kept. Each entry also
 * keeps what was rejected and why, so later model passes can be told not to report it again.
 */
const EntrySchema = z.object({
  fingerprint: z.string(),
  title: z.string().max(300).default(''),
  file: z.string().max(1024).default(''),
  /** wrong-trace, intended-behavior, already-handled, or "dismissed". */
  reason: z.string().max(60).default(''),
  note: z.string().max(4000).default(''),
  at: z.string().default(''),
});
export type Suppression = z.infer<typeof EntrySchema>;

const FileSchema = z.union([
  z.object({ entries: z.array(EntrySchema) }),
  // Before 0.3.0 only fingerprints were kept.
  z.object({ fingerprints: z.array(z.string()) }).transform(({ fingerprints }) => ({ entries: fingerprints.map((fingerprint) => EntrySchema.parse({ fingerprint })) })),
]);

const pathFor = (repoId: string): string => {
  if (!/^[a-f0-9]{12}$/.test(repoId)) throw new Error('invalid repository id');
  return join(tracelyHome(), 'suppressions', `${repoId}.json`);
};

/** Newest first. */
export async function loadSuppressionEntries(repoId: string): Promise<Suppression[]> {
  try {
    const { entries } = FileSchema.parse(JSON.parse(await readFile(pathFor(repoId), 'utf8')));
    return [...entries].sort((a, b) => b.at.localeCompare(a.at));
  } catch (err) {
    if (!isNotFound(err)) log('warn', 'discarding unreadable suppression list', err);
    return [];
  }
}

export async function loadSuppressions(repoId: string): Promise<Set<string>> {
  return new Set((await loadSuppressionEntries(repoId)).map((e) => e.fingerprint));
}

/** Records a rejection (with what and why), or forgets one when `entry` is null. */
export async function setSuppressed(repoId: string, fingerprint: string, entry: Omit<Suppression, 'fingerprint' | 'at'> | null): Promise<void> {
  const current = await loadSuppressionEntries(repoId);
  const others = current.filter((e) => e.fingerprint !== fingerprint);
  if (!entry && others.length === current.length) return;
  const next = entry ? [{ ...entry, fingerprint, at: new Date().toISOString() }, ...others] : others;
  await writeJsonAtomic(pathFor(repoId), { entries: next });
}
