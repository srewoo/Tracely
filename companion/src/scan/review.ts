import { DEFAULT_MAX_SCAN_TOKENS, SCAN_BATCH_CODE_TOKENS, SCAN_MAX_FINDINGS, TracelyError, codeBudget, type Finding, type Provenance, type RepoRecord, type RunStart } from '@tracely/shared';
import { isCancelError, isCancelled } from '../cancel';
import { log } from '../log';
import type { RunControl } from '../investigate/controller';
import { contextBudget, modelPass } from '../investigate/model-pass';
import { systemPrompt } from '../investigate/prompt';
import { estimateTokens } from '../investigate/windows';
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

/** Tells the model which lines in this batch changed, for diff-focused scans. */
function withChanges(prompt: string, windows: ReadonlyArray<{ file: string; startLine: number; endLine: number }>, focus: Focus): string {
  const notes = [...new Set(windows.map((w) => w.file))].flatMap((file) => {
    const ranges = (focus.get(file) ?? []).filter(([a, b]) => windows.some((w) => w.file === file && a <= w.endLine && b >= w.startLine));
    return ranges.length ? [`${file}: ${ranges.map(([a, b]) => (b >= Number.MAX_SAFE_INTEGER ? 'new file' : a === b ? `${a}` : `${a}-${b}`)).join(', ')}`] : [];
  });
  return notes.length ? `${prompt}\n\nThese lines changed in the diff under review; bugs are most likely in or around them:\n${notes.join('\n')}` : prompt;
}

/**
 * Sends every file in `files` (highest risk first), whole, in as many requests as it takes, until
 * everything is covered or the time or token limit is reached. Findings from every batch are kept.
 */
export async function batchedReview(ctl: RunControl, repo: RepoRecord, req: RunStart, files: readonly string[], opts: {
  readonly deadline: number;
  readonly maxScanTokens?: number | undefined;
  readonly focus?: Focus;
}): Promise<ReviewResult> {
  const window = await contextBudget(req);
  const budget = Math.min(SCAN_BATCH_CODE_TOKENS, codeBudget(window) - estimateTokens(systemPrompt(SCAN_MAX_FINDINGS) + req.symptom) - OVERHEAD_TOKENS);
  if (budget < 500) throw new TracelyError('CONTEXT_LIMIT');
  const maxTokens = opts.maxScanTokens ?? DEFAULT_MAX_SCAN_TOKENS;
  const findings: Finding[] = [];
  let promptTokens = 0;
  let redactions = 0;
  let batches = 0;
  let reviewed = 0;
  const reviewedFiles: string[] = [];
  let failedBatches = 0;
  let failedInARow = 0;
  let lastError: unknown;
  let stoppedBy: 'time' | 'tokens' | 'error' | 'cancelled' | undefined;
  const focus = opts.focus ?? new Map();
  for await (const batch of unitBatches(repo.path, files, budget, focus)) {
    if (isCancelled()) { stoppedBy = 'cancelled'; break; }
    if (Date.now() > opts.deadline) { stoppedBy = 'time'; break; }
    if (promptTokens + batch.tokens > maxTokens) { stoppedBy = 'tokens'; break; }
    await ctl.stage('analyzing', reviewed);
    try {
      const pass = await modelPass({ ...req, symptom: withChanges(req.symptom, batch.windows, focus) }, repo, batch.windows, window, async () => undefined, SCAN_MAX_FINDINGS);
      findings.push(...pass.findings.map((f) => ({ ...f, id: `m${batches + 1}-${f.id}` })));
      promptTokens += pass.promptTokens;
      redactions += pass.redactions;
    } catch (err) {
      // Cancelling keeps what earlier batches found.
      if (isCancelError(err)) { stoppedBy = 'cancelled'; break; }
      // A wrong key or model fails every batch: say so at once. A slow or flaky provider only costs this batch.
      if (!isTransient(err)) throw err;
      log('warn', `model review batch ${batches + failedBatches + 1} failed; continuing`, err);
      lastError = err;
      failedBatches++;
      if (++failedInARow >= MAX_FAILED_IN_A_ROW) { stoppedBy = 'error'; break; }
      continue;
    }
    failedInARow = 0;
    batches++;
    reviewed += batch.completed.length;
    reviewedFiles.push(...batch.completed);
  }
  if (batches === 0 && lastError) throw lastError;
  if (!isCancelled()) await ctl.stage('validating', reviewed);
  return { findings, promptTokens, redactions, window, reviewedFiles, coverage: { files: reviewed, of: files.length, batches, ...(failedBatches ? { failedBatches } : {}), ...(stoppedBy ? { stoppedBy } : {}) } };
}
