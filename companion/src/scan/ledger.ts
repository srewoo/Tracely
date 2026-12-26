import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { FindingSchema, type Finding } from '@tracely/shared';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { tracelyHome } from '../paths';
import { insideRepo } from '../repo-read';

/**
 * Which files a model has already reviewed in a repository, at which content, and what that review found
 * (after the second review). A continued rescan skips those files while they stay unchanged and carries
 * their findings over, so a large repository is covered across several budget-limited scans.
 *
 * Bump VERSION when the scan prompt changes enough that old reviews should not be reused.
 */
// 2: the scan prompt gained security and enum checks.
const VERSION = 2;
const MAX_FINDINGS_PER_FILE = 50;

const EntrySchema = z.object({ hash: z.string(), reviewedAt: z.string(), findings: z.array(FindingSchema).max(MAX_FINDINGS_PER_FILE) });
const LedgerSchema = z.object({ version: z.number(), reviewer: z.string(), files: z.record(z.string(), EntrySchema) });
type Ledger = z.infer<typeof LedgerSchema>;

const ledgerPath = (repoId: string, reviewer: string): string =>
  join(tracelyHome(), 'coverage', repoId, `${createHash('sha1').update(reviewer).digest('hex').slice(0, 16)}.json`);

/** Who reviewed: the scan model plus the second-review model, since either changes what a review finds. */
export const reviewerKey = (model: string, reviewModel?: string): string => `v${VERSION}|${model}|${reviewModel ?? ''}`;

export async function contentHash(repoPath: string, file: string): Promise<string | null> {
  const real = await insideRepo(repoPath, file);
  const text = real ? await readFile(real).catch(() => null) : null;
  return text ? createHash('sha1').update(text).digest('hex') : null;
}

async function load(repoId: string, reviewer: string): Promise<Ledger> {
  const empty: Ledger = { version: VERSION, reviewer, files: {} };
  try {
    const parsed = LedgerSchema.parse(JSON.parse(await readFile(ledgerPath(repoId, reviewer), 'utf8')));
    return parsed.version === VERSION && parsed.reviewer === reviewer ? parsed : empty;
  } catch (err) {
    if (!isNotFound(err)) log('warn', 'discarding an unreadable review ledger', err);
    return empty;
  }
}

/** Files in `files` this reviewer already reviewed at their current content. */
export async function alreadyReviewed(repoId: string, repoPath: string, reviewer: string, files: readonly string[]): Promise<Map<string, readonly Finding[]>> {
  const ledger = await load(repoId, reviewer);
  const out = new Map<string, readonly Finding[]>();
  for (const file of files) {
    const entry = ledger.files[file];
    if (entry && entry.hash === (await contentHash(repoPath, file))) out.set(file, entry.findings);
  }
  return out;
}

/** The file a finding belongs to: its first evidence file the review covered, else its first evidence file. */
function ownerOf(f: Finding, reviewed: ReadonlySet<string>): string | undefined {
  return f.evidence.find((e) => reviewed.has(e.file))?.file ?? f.evidence[0]?.file;
}

const clean = ({ review: _r, lifecycle: _l, suppressed: _s, fingerprint: _f, reused: _u, ...f }: Finding): Finding => f;

/** Records a finished review: every file it covered, with the findings that survived the second review. */
export async function recordReviewed(repoId: string, repoPath: string, reviewer: string, files: readonly string[], findings: readonly Finding[]): Promise<void> {
  if (files.length === 0) return;
  const ledger = await load(repoId, reviewer);
  const reviewed = new Set(files);
  const byFile = new Map<string, Finding[]>();
  for (const f of findings) {
    const owner = ownerOf(f, reviewed);
    if (owner && reviewed.has(owner)) byFile.set(owner, [...(byFile.get(owner) ?? []), clean(f)]);
  }
  const at = new Date().toISOString();
  for (const file of files) {
    const hash = await contentHash(repoPath, file);
    if (hash) ledger.files[file] = { hash, reviewedAt: at, findings: (byFile.get(file) ?? []).slice(0, MAX_FINDINGS_PER_FILE) };
  }
  await writeJsonAtomic(ledgerPath(repoId, reviewer), ledger);
}

/** Findings carried over from earlier reviews, with ids that cannot collide with this scan's. */
export function reusedFindings(reused: ReadonlyMap<string, readonly Finding[]>): Finding[] {
  return [...reused.values()].flat().map((f, i) => ({ ...clean(f), id: `r${i + 1}`, reused: true }));
}
