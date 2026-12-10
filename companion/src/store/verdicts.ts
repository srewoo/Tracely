import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { ProviderKindSchema, type Finding, type Run } from '@tracely/shared';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { tracelyHome } from '../paths';

/**
 * Every verdict the user gave, kept apart from runs: runs are pruned (50 per repository), and the quality
 * view must not lose a model's track record with them. One entry per repository, model, and finding.
 */
const EntrySchema = z.object({
  repoId: z.string(),
  provider: ProviderKindSchema.nullable(),
  model: z.string(),
  fingerprint: z.string(),
  verdict: z.enum(['useful', 'incorrect']).optional(),
  reason: z.enum(['wrong-trace', 'intended-behavior', 'already-handled']).optional(),
  dismissed: z.boolean(),
  doubleChecked: z.boolean(),
  disputed: z.boolean(),
  at: z.string(),
});
export type VerdictEntry = z.infer<typeof EntrySchema>;
const FileSchema = z.object({ entries: z.array(EntrySchema) });

const MAX_ENTRIES = 20_000;
const ledgerPath = (): string => join(tracelyHome(), 'quality', 'verdicts.json');
export const RULES_MODEL = 'built-in rules';

export async function loadVerdicts(): Promise<VerdictEntry[]> {
  try {
    return FileSchema.parse(JSON.parse(await readFile(ledgerPath(), 'utf8'))).entries;
  } catch (err) {
    if (!isNotFound(err)) log('warn', 'discarding unreadable verdict ledger', err);
    return [];
  }
}

/** Which model a finding came from: static rule hits count for the built-in rules, whatever run showed them. */
export function sourceOf(run: Run, f: Finding): { provider: VerdictEntry['provider']; model: string } {
  if (f.evidence.every((e) => e.type === 'static') || !run.provenance) return { provider: null, model: RULES_MODEL };
  return { provider: run.provenance.provider, model: run.provenance.model };
}

/** Records the finding's current verdict; a finding with no verdict and not dismissed is removed. */
export async function recordVerdict(run: Run, f: Finding, fingerprint: string): Promise<void> {
  const { provider, model } = sourceOf(run, f);
  const key = (e: VerdictEntry): boolean => e.repoId === run.repoId && e.model === model && e.provider === provider && e.fingerprint === fingerprint;
  const others = (await loadVerdicts()).filter((e) => !key(e));
  const r = f.review;
  const judged = r?.verdict !== undefined || r?.status === 'dismissed';
  const entry: VerdictEntry | null = judged ? {
    repoId: run.repoId, provider, model, fingerprint,
    ...(r?.verdict ? { verdict: r.verdict } : {}), ...(r?.reason ? { reason: r.reason } : {}),
    dismissed: r?.status === 'dismissed', doubleChecked: f.doubleChecked === true, disputed: f.disputed !== undefined,
    at: new Date().toISOString(),
  } : null;
  await writeJsonAtomic(ledgerPath(), { entries: (entry ? [entry, ...others] : others).slice(0, MAX_ENTRIES) });
}
