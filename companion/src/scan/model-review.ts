import { isLocalProvider, type CompanionRequest, type Finding, type Provenance, type RepoRecord, type ScanReport } from '@tracely/shared';
import { isCancelError, isCancelled } from '../cancel';
import { now, type RunControl } from '../investigate/controller';
import { contextBudget, reviewRequest } from '../investigate/model-pass';
import { lowered, skepticPass, type SkepticResult } from '../investigate/skeptic';
import { log } from '../log';
import { alreadyReviewed, recordReviewed, reusedFindings, reviewerKey } from './ledger';
import { UNREVIEWED_SHOWN } from './outcome';
import { recencyScores } from './recency';
import { batchedReview } from './review';
import type { RiskRanking } from './risk';
import type { Focus } from './units';
import { isSecretFile } from '../investigate/secrets';

type ScanStart = CompanionRequest<'scan.start'>;

const RISK_PROMPT = [
  'Review each function shown for bugs. Excerpts marked "context" are functions it calls or places that call it, shown so you can judge it; do not review them on their own.',
  'Report a failure only if an input or state that triggers it can actually arrive: from a caller shown, or because the function is an entry point (an HTTP or gRPC handler, a job, a public API).',
  'If a caller shown validates, defaults, or always sets the value, or a type or framework guarantee rules it out, it is not a bug.',
  'For each function, ask how it can fail: unusual inputs (empty, null, zero, negative, very large, non-integer, unicode, encoded), off-by-one limits, wrong defaults or fallbacks,',
  'ignored errors, values that bypass a check, and state it changes that callers do not expect.',
  'Check enum and status handling too: a switch or if-chain that misses a value the type allows, a default branch that silently accepts an unknown value,',
  'a value compared against a misspelled or wrong-case enum string, and a value read from input or storage used as an enum without checking it is one.',
  'Report every distinct failure the code clearly shows, citing the line where it goes wrong. One function can have several: finding one is not a reason to stop reading it.',
].join(' ');

const SECURITY_PROMPT = [
  'Also report security failures the code clearly shows, as category "security":',
  'request input reaching a SQL query, shell command, file path, URL fetched by the server, template, HTML inserted into a page, or eval without being bound, escaped, or checked;',
  'a handler that reads or changes a record without checking the caller is signed in and owns it or belongs to its tenant;',
  'secrets, tokens, or personal data written to logs or returned in responses; tokens compared with == instead of a constant-time compare;',
  'weak or misused crypto (MD5 or SHA-1 for passwords, a fixed IV or key, Math.random for tokens); and untrusted data deserialized with pickle, YAML load, or similar.',
  'Name the input that reaches the dangerous call in the trigger.',
].join(' ');

const PERFORMANCE_PROMPT = 'Also report performance failures the code clearly shows: a database query or network call made once per item of a list that can grow (N+1), a query or read with no limit over data that grows, or a whole table or file loaded into memory.';

/**
 * Order for the model review: rule hits, recent changes, files on a mapped flow, and defect-risk signals
 * (past fixes and churn when there is history, branching, fan-in), riskiest first.
 */
export function rankForModel(
  paths: readonly string[], findings: readonly Finding[], flowFiles: ReadonlySet<string>, recent: ReadonlyMap<string, number>, risk: ReadonlyMap<string, number> = new Map(),
) {
  const hits = new Map<string, number[]>();
  for (const f of findings) for (const e of f.evidence) hits.set(e.file, [...(hits.get(e.file) ?? []), e.startLine]);
  return paths
    .map((file) => ({ file, score: (hits.get(file)?.length ?? 0) * 3 + (recent.get(file) ?? 0) + (flowFiles.has(file) ? 2 : 0) + (risk.get(file) ?? 0), lines: hits.get(file) ?? [1] }))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
}

/** Reviews of unchanged files are reused only for whole-repository and directory scans: a changes scan reviews other parts. */
const canReuse = (scope: ScanStart['scope']): boolean => scope.kind !== 'changed';

export interface ReviewContext {
  /** In-scope source files, tests excluded. */
  readonly sources: readonly string[];
  readonly rules: readonly Finding[];
  readonly flowFiles: ReadonlySet<string>;
  readonly risk: RiskRanking;
  readonly focus: Focus;
  readonly sha: string;
  readonly performance: boolean;
}

/** Runs the second review, or on cancellation returns the findings unchecked and at low confidence. */
async function secondReview(req: Parameters<typeof reviewRequest>[0], input: ScanStart, repo: RepoRecord, findings: readonly Finding[], window: number): Promise<SkepticResult & { ran: boolean }> {
  const unchecked = { findings: findings.map(lowered), promptTokens: 0, verification: { checked: 0, confirmed: 0, rejected: 0 }, rejections: [], ran: false };
  if (isCancelled()) return unchecked;
  const review = reviewRequest(req, input.reviewModel);
  return skepticPass(review, repo, [...findings], input.reviewModel ? await contextBudget(review) : window)
    .then((r) => ({ ...r, ran: true }))
    .catch((err: unknown) => {
      if (isCancelError(err)) return unchecked;
      throw err;
    });
}

/**
 * The model part of a scan: rank, skip files already reviewed (a continued rescan), review the rest in
 * batches, run the second review, and remember what was reviewed for the next continued rescan.
 */
export async function modelReview(ctl: RunControl, repo: RepoRecord, input: ScanStart & { model: NonNullable<ScanStart['model']> }, deadline: number, ctx: ReviewContext): Promise<{
  findings: Finding[]; provenance: Provenance; report: Pick<ScanReport, 'unreviewed' | 'reused'>;
}> {
  const req = {
    repoId: repo.repoId, symptom: [RISK_PROMPT, SECURITY_PROMPT, ...(ctx.performance ? [PERFORMANCE_PROMPT] : [])].join(' '), model: input.model.name, provider: input.model.provider,
    apiKey: input.model.apiKey, allowRemote: input.model.allowRemote, maxRequestTokens: input.maxRequestTokens,
  };
  const order = rankForModel(ctx.sources, ctx.rules, ctx.flowFiles, await recencyScores(repo.path), ctx.risk.scores).map((r) => r.file).filter((f) => !isSecretFile(f));
  const reviewer = reviewerKey(input.model.name, input.reviewModel?.name);
  const reused = input.reuse && canReuse(input.scope) ? await alreadyReviewed(repo.repoId, repo.path, reviewer, order) : new Map<string, readonly Finding[]>();
  const toReview = order.filter((f) => !reused.has(f));
  const pass = await batchedReview(ctl, repo, req, toReview, { deadline, maxScanTokens: input.maxScanTokens, focus: ctx.focus });
  const checked = await secondReview(req, input, repo, pass.findings, pass.window);
  if (isCancelled() && pass.coverage.stoppedBy === undefined) pass.coverage.stoppedBy = 'cancelled';
  // Only reviews the second review finished are remembered: an unchecked one would be reused unchecked.
  if (checked.ran && canReuse(input.scope)) {
    await recordReviewed(repo.repoId, repo.path, reviewer, pass.reviewedFiles, checked.findings).catch((err: unknown) => log('warn', 'could not save the review ledger', err));
  }
  const provenance: Provenance = {
    repoId: repo.repoId, sha: ctx.sha, source: repo.source, provider: input.model.provider.kind, model: input.model.name,
    local: isLocalProvider(input.model.provider, input.model.name) && (!input.reviewModel || isLocalProvider(input.reviewModel.provider, input.reviewModel.name)),
    ...(input.reviewModel ? { reviewModel: input.reviewModel.name } : {}), promptTokens: pass.promptTokens + checked.promptTokens, redactions: pass.redactions,
    coverage: pass.coverage, verification: checked.verification, startedAt: ctl.current().startedAt, finishedAt: now(),
  };
  const reviewed = new Set(pass.reviewedFiles);
  const carried = reusedFindings(reused);
  return {
    findings: [...checked.findings, ...carried], provenance,
    report: { unreviewed: toReview.filter((f) => !reviewed.has(f)).slice(0, UNREVIEWED_SHOWN), ...(reused.size > 0 ? { reused: { files: reused.size, findings: carried.length } } : {}) },
  };
}
