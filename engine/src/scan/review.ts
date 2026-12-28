import { DEFAULT_MAX_SCAN_TOKENS, SCAN_BATCH_CODE_TOKENS, SCAN_MAX_FINDINGS, TracelyError, codeBudget, isLocalProvider, type Finding, type Provenance, type RepoRecord } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { log } from '../log';
import type { RunControl } from '../investigate/controller';
import { contextBudget, modelPass, type RunInput } from '../investigate/model-pass';
import { systemPrompt } from '../investigate/prompt';
import { estimateTokens, type CoverageBatch } from '../investigate/windows';
import { unitBatches, type Focus } from './units';

// Room for the map hints and the prompt wrapper around the code, on top of the system prompt.
const OVERHEAD_TOKENS = 1500;
const MAX_FAILED_IN_A_ROW = 3;
const TRANSIENT = new Set(['PROVIDER_UNREACHABLE', 'OLLAMA_UNREACHABLE', 'RATE_LIMITED', 'MODEL_OUTPUT_INVALID']);

export const isTransient = (err: unknown): boolean => err instanceof TracelyError && TRANSIENT.has(err.code);

export interface ReviewResult {
  readonly findings: Finding[];
  readonly promptTokens: number;
  readonly redactions: number;
  readonly coverage: NonNullable<Provenance['coverage']>;
  /** The context window used, so a follow-up pass can use the same size. */
  readonly window: number;
  /** Files every part of which the model review was sent. */
  readonly reviewedFiles: readonly string[];
}

export interface ReviewOptions {
  readonly deadline: number;
  readonly maxScanTokens?: number | undefined;
  readonly focus?: Focus;
  /** Files an earlier reading already counted, so progress doesn't start over. */
  readonly progressFrom?: number;
}

/** Tells the model which lines in this batch changed, for diff-focused scans. */
function withChanges(prompt: string, windows: ReadonlyArray<{ file: string; startLine: number; endLine: number }>, focus: Focus): string {
  const notes = [...new Set(windows.map((w) => w.file))].flatMap((file) => {
    const ranges = (focus.get(file) ?? []).filter(([a, b]) => windows.some((w) => w.file === file && a <= w.endLine && b >= w.startLine));
    return ranges.length ? [`${file}: ${ranges.map(([a, b]) => (b >= Number.MAX_SAFE_INTEGER ? 'new file' : a === b ? `${a}` : `${a}-${b}`)).join(', ')}`] : [];
  });
  return notes.length ? `${prompt}\n\nThese lines changed in the diff under review; bugs are most likely in or around them:\n${notes.join('\n')}` : prompt;
}

/** Review requests in flight at once. A local model runs one at a time; it has one GPU or CPU to itself. */
const REMOTE_PARALLEL = 4;

interface Tally {
  findings: Finding[];
  promptTokens: number;
  redactions: number;
  /** Estimated tokens of requests sent and not yet answered, so parallel requests can't overshoot the limit. */
  pending: number;
  taken: number;
  batches: number;
  reviewed: number;
  reviewedFiles: string[];
  failedBatches: number;
  failedInARow: number;
  lastError: unknown;
  stoppedBy: 'time' | 'tokens' | 'error' | 'cancelled' | undefined;
}

/** Hands out batches one at a time: an async generator must not be advanced by two callers at once. */
function serial<T>(source: AsyncGenerator<T>): () => Promise<T | undefined> {
  let last: Promise<unknown> = Promise.resolve();
  return () => {
    const next = last.then(async () => (await source.next()).value as T | undefined);
    last = next.catch(() => undefined);
    return next;
  };
}

/**
 * Sends every file in `files` (highest risk first), whole, in as many requests as it takes, until
 * everything is covered or the time or token limit is reached. Findings from every batch are kept.
 * Remote providers get a few requests at a time: one at a time, a scan of a mid-sized repository ran
 * into its time limit long before its token limit.
 */
export async function batchedReview(ctl: RunControl, repo: RepoRecord, req: RunInput, files: readonly string[], opts: ReviewOptions): Promise<ReviewResult> {
  const window = await contextBudget(req);
  const budget = Math.min(SCAN_BATCH_CODE_TOKENS, codeBudget(window) - estimateTokens(systemPrompt(SCAN_MAX_FINDINGS) + req.symptom) - OVERHEAD_TOKENS);
  if (budget < 500) throw new TracelyError('CONTEXT_LIMIT');
  const maxTokens = opts.maxScanTokens ?? DEFAULT_MAX_SCAN_TOKENS;
  const focus = opts.focus ?? new Map();
  const shown = (): number => Math.max(opts.progressFrom ?? 0, t.reviewed);
  const t: Tally = { findings: [], promptTokens: 0, redactions: 0, pending: 0, taken: 0, batches: 0, reviewed: 0, reviewedFiles: [], failedBatches: 0, failedInARow: 0, lastError: undefined, stoppedBy: undefined };
  const take = serial(unitBatches(repo.path, files, budget, focus));
  let fatal: unknown;

  /** Releases the tokens the worker reserved for this batch. */
  const reviewOne = async (batch: CoverageBatch, n: number): Promise<void> => {
    try {
      const pass = await modelPass({ ...req, symptom: withChanges(req.symptom, batch.windows, focus) }, repo, batch.windows, window, async () => undefined, { maxFindings: SCAN_MAX_FINDINGS, thorough: true });
      t.findings.push(...pass.findings.map((f) => ({ ...f, id: `m${n}-${f.id}` })));
      t.promptTokens += pass.promptTokens;
      t.redactions += pass.redactions;
      t.failedInARow = 0;
      t.batches++;
      t.reviewed += batch.completed.length;
      t.reviewedFiles.push(...batch.completed);
    } catch (err) {
      // Cancelling keeps what earlier batches found.
      if (isCancelError(err)) { t.stoppedBy ??= 'cancelled'; return; }
      // A wrong key or model fails every batch: say so at once. A slow or flaky provider only costs this batch.
      if (!isTransient(err)) { fatal ??= err; t.stoppedBy ??= 'error'; return; }
      log('warn', `model review batch ${n} failed; continuing`, err);
      t.lastError = err;
      t.failedBatches++;
      if (++t.failedInARow >= MAX_FAILED_IN_A_ROW) t.stoppedBy ??= 'error';
    } finally {
      t.pending -= batch.tokens;
    }
  };

  const worker = async (): Promise<void> => {
    while (t.stoppedBy === undefined) {
      if (ctl.signal.aborted) { t.stoppedBy = 'cancelled'; return; }
      if (Date.now() > opts.deadline) { t.stoppedBy = 'time'; return; }
      const batch = await take();
      if (!batch || t.stoppedBy !== undefined) return;
      if (t.promptTokens + t.pending + batch.tokens > maxTokens) { t.stoppedBy = 'tokens'; return; }
      // Reserved before anything else is awaited, or parallel workers would all see the same room left.
      t.pending += batch.tokens;
      try {
        await ctl.stage('analyzing', shown());
      } catch (err) {
        t.pending -= batch.tokens;
        throw err;
      }
      await reviewOne(batch, ++t.taken);
    }
  };

  await Promise.all(Array.from({ length: isLocalProvider(req.provider, req.model) ? 1 : REMOTE_PARALLEL }, worker));
  if (fatal) throw fatal;
  if (t.batches === 0 && t.lastError) throw t.lastError;
  if (!ctl.signal.aborted) await ctl.stage('validating', shown());
  // Parallel answers arrive in any order; the report is ordered by batch so two runs read the same.
  t.findings.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const coverage = { files: t.reviewed, of: files.length, batches: t.batches, ...(t.failedBatches ? { failedBatches: t.failedBatches } : {}), ...(t.stoppedBy ? { stoppedBy: t.stoppedBy } : {}) };
  return { findings: t.findings, promptTokens: t.promptTokens, redactions: t.redactions, window, reviewedFiles: t.reviewedFiles, coverage };
}
