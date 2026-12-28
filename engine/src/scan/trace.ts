import { DEFAULT_MAX_SCAN_TOKENS, type Finding, type RepoRecord } from '@tracely/shared';
import { isCancelError } from '../cancel';
import type { RunControl } from '../investigate/controller';
import type { RunInput } from '../investigate/model-pass';
import { log } from '../log';
import { TRACE_PROMPT } from './prompts';
import { batchedReview, type ReviewOptions, type ReviewResult } from './review';

/** Lines apart two citations may be and still point at the same place. */
const NEAR = 3;
const SAME_WORDS = 0.3;

const wordsOf = (f: Finding): Set<string> => new Set(`${f.title} ${f.summary}`.toLowerCase().match(/[a-z_]\w{3,}/g) ?? []);

/** The same bug told twice: the same place, in largely the same words. Different bugs on one line differ in words. */
export function sameBug(a: Finding, b: Finding): boolean {
  const near = a.evidence.some((x) => b.evidence.some((y) => x.file === y.file && x.startLine <= y.endLine + NEAR && y.startLine <= x.endLine + NEAR));
  if (!near) return false;
  const [mine, theirs] = [wordsOf(a), wordsOf(b)];
  const shared = [...mine].filter((w) => theirs.has(w)).length;
  return shared / Math.max(1, Math.min(mine.size, theirs.size)) >= SAME_WORDS;
}

/**
 * Reads the same files again, riskiest first, asking the model to run each function on awkward inputs.
 * Uses only the time and tokens the first reading left, and never undoes it: coverage stays the first
 * reading's, and a failure here is logged. Repeats of the first reading's findings are dropped.
 */
export async function traceReview(ctl: RunControl, repo: RepoRecord, req: RunInput, files: readonly string[], opts: ReviewOptions, first: ReviewResult): Promise<ReviewResult> {
  const left = (opts.maxScanTokens ?? DEFAULT_MAX_SCAN_TOKENS) - first.promptTokens;
  if (first.coverage.stoppedBy !== undefined || files.length === 0 || left <= 0 || Date.now() > opts.deadline) return first;
  try {
    const again = await batchedReview(ctl, repo, { ...req, symptom: TRACE_PROMPT }, files, { ...opts, maxScanTokens: left, progressFrom: first.coverage.files });
    const fresh = again.findings.filter((f) => !first.findings.some((g) => sameBug(f, g))).map((f) => ({ ...f, id: `t${f.id}` }));
    return {
      ...first, findings: [...first.findings, ...fresh], promptTokens: first.promptTokens + again.promptTokens, redactions: first.redactions + again.redactions,
      coverage: { ...first.coverage, traced: again.coverage.files },
    };
  } catch (err) {
    if (isCancelError(err)) return { ...first, coverage: { ...first.coverage, stoppedBy: 'cancelled' } };
    log('warn', 'the tracing pass failed; keeping the first reading', err);
    return first;
  }
}
