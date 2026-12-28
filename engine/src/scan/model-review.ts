import { isLocalProvider, type EngineRequest, type Finding, type Provenance, type RepoRecord, type ScanReport } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { now, type RunControl } from '../investigate/controller';
import { contextBudget, reviewRequest } from '../investigate/model-pass';
import { lowered, skepticPass, type SkepticResult } from '../investigate/skeptic';
import { log } from '../log';
import { alreadyReviewed, recordReviewed, reusedFindings, reviewerKey } from './ledger';
import { UNREVIEWED_SHOWN } from './outcome';
import { recencyScores } from './recency';
import { PERFORMANCE_PROMPT, RISK_PROMPT, SECURITY_PROMPT } from './prompts';
import { batchedReview } from './review';
import type { RiskRanking } from './risk';
import { traceReview } from './trace';
import type { Focus } from './units';
import { isSecretFile } from '../investigate/secrets';

type ScanStart = EngineRequest<'scan.start'>;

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
  if (req.signal?.aborted) return unchecked;
  const review = reviewRequest(req, input.reviewModel);
  return skepticPass(review, repo, [...findings], input.reviewModel ? await contextBudget(review) : window, input.scope.kind === 'changed' ? 'changes' : 'scan')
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
    apiKey: input.model.apiKey, allowRemote: input.model.allowRemote, maxRequestTokens: input.maxRequestTokens, signal: ctl.signal,
  };
  const order = rankForModel(ctx.sources, ctx.rules, ctx.flowFiles, await recencyScores(repo.path), ctx.risk.scores).map((r) => r.file).filter((f) => !isSecretFile(f));
  const reviewer = reviewerKey(input.model.name, input.reviewModel?.name);
  const reused = input.reuse && canReuse(input.scope) ? await alreadyReviewed(repo.repoId, repo.path, reviewer, order) : new Map<string, readonly Finding[]>();
  const toReview = order.filter((f) => !reused.has(f));
  const opts = { deadline, maxScanTokens: input.maxScanTokens, focus: ctx.focus };
  const pass = await traceReview(ctl, repo, req, toReview, opts, await batchedReview(ctl, repo, req, toReview, opts));
  const checked = await secondReview(req, input, repo, pass.findings, pass.window);
  if (ctl.signal.aborted && pass.coverage.stoppedBy === undefined) pass.coverage.stoppedBy = 'cancelled';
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
