import { TracelyError, codeBudget, isLocalProvider, type RepoRecord, type Run, type RunStart } from '@tracely/shared';
import type { Emitter } from '../host/dispatch';
import { ensureClone } from '../repo/connect';
import { withLocalChanges } from '../repo/local-changes';
import { freshen, touchRepo } from '../repo/maintenance';
import { runGit } from '../repo/git';
import { getRepo } from '../repo/registry';
import { saveRun } from '../store/runs';
import { execute, newRunId, now, type RunControl } from './controller';
import { cachedMap } from '../analysis/map';
import { expandQuery, flowNeighbors, needsExpansion } from './expand';
import { extractKeywords, type Keyword } from './keywords';
import { checkProvider, checkReviewModel, contextBudget, modelPass, reviewRequest } from './model-pass';
import { SYSTEM_PROMPT } from './prompt';
import { grepFiles, type FileHits } from './rank';
import { skepticPass } from './skeptic';
import { buildWindows, estimateTokens, type FileWindow } from './windows';
import { loadSymbols, rankBySymbols, scaleSymbolHits } from './symbol-rank';
import { loadRepoConfig, scopeFilter } from '../repo/config';

const MIN_BUDGET = 500;
// Files matching far fewer symptom terms than the best file add cost, not signal. Always keep the top few.
const RELEVANCE_FLOOR = 0.2;
const MIN_FILES = 3;

export function relevant<T extends { readonly score: number }>(ranked: readonly T[]): T[] {
  const top = ranked[0]?.score ?? 0;
  return ranked.filter((h, i) => i < MIN_FILES || h.score >= top * RELEVANCE_FLOOR);
}

function symptomText(input: RunStart): string {
  const { route, errorText, steps, runtime } = input.context ?? {};
  return [input.symptom, route, errorText, steps, runtime].filter(Boolean).join('\n');
}

const MODEL_FILE_SHARE = 0.8;

function merge(ranked: readonly FileHits[], extra: readonly FileHits[]): FileHits[] {
  const have = new Set(ranked.map((h) => h.file));
  return [...ranked, ...extra.filter((h) => !have.has(h.file))].sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
}

/**
 * Adds files whose function names and paths match the symptom's words (split, stemmed, with their usual
 * code spellings), from the symbol index saved with the code map. A file grep also found gets a boost;
 * a file only the names match joins below grep's exact matches.
 */
async function withSymbolHits(repo: RepoRecord, ranked: readonly FileHits[], text: string): Promise<FileHits[]> {
  const index = await loadSymbols(repo.repoId).catch(() => null);
  if (!index) return [...ranked];
  const symbolHits = scaleSymbolHits(rankBySymbols(index, text), ranked[0]?.score ?? 0);
  if (symbolHits.length === 0) return [...ranked];
  const bySymbol = new Map(symbolHits.map((h) => [h.file, h]));
  const boosted = ranked.map((h) => {
    const s = bySymbol.get(h.file);
    return s ? { ...h, score: h.score + s.score / 2, lines: [...new Set([...h.lines, ...s.lines])].sort((a, b) => a - b) } : h;
  });
  return merge(boosted, symbolHits);
}

/**
 * Grep for the symptom's own terms; when they are all plain words, add the model's translation into
 * code terms and files; then pull in files further along the mapped flows through the best hits.
 */
async function candidates(repo: RepoRecord, input: RunStart, numCtx: number): Promise<{ ranked: FileHits[]; promptTokens: number }> {
  const text = symptomText(input);
  const own = extractKeywords(text);
  let ranked = own.length > 0 ? await grepFiles(repo.path, own) : [];
  let promptTokens = 0;
  if (needsExpansion(own, ranked)) {
    const expansion = await expandQuery(input, repo.path, numCtx, text);
    promptTokens = expansion.promptTokens;
    const terms = expansion.keywords.filter((k) => !own.some((o) => o.term.toLowerCase() === k.term.toLowerCase()));
    const all: Keyword[] = [...own, ...terms];
    if (terms.length > 0) ranked = await grepFiles(repo.path, all);
    const top = ranked[0]?.score ?? 1;
    // ponytail: a named file with no grep hit is sent from its top; windows around its definitions would be better.
    const named = expansion.files.map((file) => ranked.find((h) => h.file === file) ?? { file, score: top * MODEL_FILE_SHARE, lines: [1] });
    ranked = merge(ranked.map((h) => (expansion.files.includes(h.file) ? { ...h, score: h.score + top * MODEL_FILE_SHARE } : h)), named);
  }
  ranked = await withSymbolHits(repo, ranked, text);
  const map = await cachedMap(repo.repoId).catch(() => null);
  if (map && ranked.length > 0) ranked = merge(ranked, flowNeighbors(map.flows, relevant(ranked)));
  // Paths the team excluded in .tracely/config.json are never sent.
  const keep = scopeFilter((await loadRepoConfig(repo.path)).config);
  return { ranked: ranked.filter((h) => keep(h.file)), promptTokens };
}

async function selectWindows(repo: RepoRecord, input: RunStart, numCtx: number): Promise<{ windows: FileWindow[]; promptTokens: number }> {
  const text = symptomText(input);
  const budget = codeBudget(numCtx) - estimateTokens(SYSTEM_PROMPT + text);
  if (budget < MIN_BUDGET) throw new TracelyError('CONTEXT_LIMIT');
  const { ranked, promptTokens } = await candidates(repo, input, numCtx);
  const windows = ranked.length > 0 ? await buildWindows(repo.path, relevant(ranked), budget) : [];
  if (windows.length === 0) throw new TracelyError('NO_CANDIDATE_FILES');
  return { windows, promptTokens };
}

async function investigate(ctl: RunControl, repo: RepoRecord, input: RunStart): Promise<Partial<Run>> {
  await ctl.stage('updating-repository');
  await ensureClone(repo, input.token);
  await freshen(repo, input.token);
  await touchRepo(repo);
  if (input.includeLocalChanges) {
    const result = await withLocalChanges(repo, () => analyzeClone(ctl, repo, input));
    return { ...result, provenance: result.provenance ? { ...result.provenance, localChanges: true } : null };
  }
  return analyzeClone(ctl, repo, input);
}

async function analyzeClone(ctl: RunControl, repo: RepoRecord, input: RunStart): Promise<Partial<Run> & { provenance: Run['provenance'] }> {
  await ctl.stage('selecting-files');
  const numCtx = await contextBudget(input);
  const { windows, promptTokens: expansionTokens } = await selectWindows(repo, input, numCtx);
  await ctl.stage('analyzing', new Set(windows.map((w) => w.file)).size);
  const first = await modelPass(input, repo, windows, numCtx, () => ctl.stage('validating'));
  // A second look at each candidate. In real-repo tests, models sometimes reported correct code as a "finding".
  const review = reviewRequest(input, input.reviewModel);
  const check = await skepticPass(review, repo, first.findings, input.reviewModel ? await contextBudget(review) : numCtx, 'keep');
  // Rejected candidates stay, marked disputed: in real-repo tests the second review wrongly rejected correct causes.
  const disputed = check.rejections.map(({ finding, reason }) => ({
    ...finding, confidence: 'low' as const, disputed: reason, confidenceRationale: `A second review disagreed: ${reason}`,
  }));
  const findings = [...check.findings, ...disputed];
  const promptTokens = expansionTokens + first.promptTokens + check.promptTokens;
  const redactions = first.redactions;
  const rejected = check.rejections[0];
  const answer = first.answer ?? (check.findings.length === 0 && rejected
    ? { explanation: `A second review of the likeliest candidate found no bug: ${rejected.reason}`, evidence: rejected.finding.evidence }
    : undefined);
  const sha = (await runGit(['rev-parse', 'HEAD'], { cwd: repo.path })).stdout.trim();
  const provenance = {
    repoId: repo.repoId, sha, source: repo.source, provider: input.provider.kind, model: input.model,
    local: isLocalProvider(input.provider, input.model) && (!input.reviewModel || isLocalProvider(input.reviewModel.provider, input.reviewModel.name)), promptTokens, redactions, verification: check.verification,
    ...(input.reviewModel ? { reviewModel: input.reviewModel.name } : {}), startedAt: ctl.current().startedAt, finishedAt: now(),
  };
  return { findings, provenance, ...(answer ? { answer } : {}) };
}

export async function startRun(input: RunStart, emit: Emitter): Promise<{ runId: string }> {
  checkProvider(input);
  checkReviewModel(input.reviewModel);
  const repo = await getRepo(input.repoId);
  const run: Run = {
    runId: newRunId(),
    kind: 'investigate',
    repoId: repo.repoId,
    symptom: input.symptom,
    ...(input.context ? { context: input.context } : {}),
    model: input.model,
    status: 'running',
    stage: 'queued',
    filesScanned: 0,
    findings: [],
    provenance: null,
    error: null,
    startedAt: now(),
    finishedAt: null,
  };
  await saveRun(run);
  void execute(run, emit, (ctl) => investigate(ctl, repo, input));
  return { runId: run.runId };
}
