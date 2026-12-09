import { TracelyError, isLocalProvider, type CompanionRequest, type Finding, type RepoRecord, type Run } from '@tracely/shared';
import { buildMap } from '../analysis/map';
import type { Emitter } from '../host/dispatch';
import { execute, newRunId, now, type RunControl } from '../investigate/controller';
import { checkProvider } from '../investigate/model-pass';
import { ensureClone } from '../repo/connect';
import { freshen, touchRepo } from '../repo/maintenance';
import { getRepo } from '../repo/registry';
import { getRun, saveRun } from '../store/runs';
import { isTestFile } from '../analysis/tests';
import { recencyScores } from './recency';
import { batchedReview } from './review';
import { lowered, skepticPass, type SkepticResult } from '../investigate/skeptic';
import { isCancelError, isCancelled } from '../cancel';
import { describeScope, scopeWithFocus } from './scope';
import { groupAndRank } from './dedupe';

type ScanStart = CompanionRequest<'scan.start'>;

const RISK_PROMPT = [
  'Review each function shown for bugs. Excerpts marked "context" are functions it calls, shown so you can judge it; do not review them on their own.',
  'For each function, ask how it can fail: unusual inputs (empty, null, zero, negative, very large, non-integer, unicode, encoded), off-by-one limits, wrong defaults or fallbacks,',
  'ignored errors, values that bypass a check, and state it changes that callers do not expect.',
  'Report every distinct failure the code clearly shows, citing the line where it goes wrong. One function can have several: finding one is not a reason to stop reading it.',
].join(' ');

async function staticFindings(repo: RepoRecord, inScope: ReadonlySet<string>): Promise<{ findings: Finding[]; flowFiles: Set<string> }> {
  const map = await buildMap(repo);
  const staticRun = map.staticRunId ? await getRun(map.staticRunId).catch(() => null) : null;
  const findings = (staticRun?.findings ?? [])
    .filter((f) => inScope.has(f.evidence[0]?.file ?? ''))
    .map(({ review: _review, lifecycle: _lifecycle, suppressed: _suppressed, fingerprint: _fp, ...f }) => f);
  const flowFiles = new Set(map.flows.flatMap((f) => f.steps.map((s) => s.file)).filter((f) => inScope.has(f)));
  return { findings, flowFiles };
}

/** Order for the model review: rule hits, recent changes, and files on a mapped flow first, then the rest. */
function rankForModel(paths: readonly string[], findings: readonly Finding[], flowFiles: ReadonlySet<string>, recent: ReadonlyMap<string, number>) {
  const hits = new Map<string, number[]>();
  for (const f of findings) for (const e of f.evidence) hits.set(e.file, [...(hits.get(e.file) ?? []), e.startLine]);
  return paths
    .map((file) => ({ file, score: (hits.get(file)?.length ?? 0) * 3 + (recent.get(file) ?? 0) + (flowFiles.has(file) ? 2 : 0), lines: hits.get(file) ?? [1] }))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
}

async function scan(ctl: RunControl, repo: RepoRecord, input: ScanStart, deadline: number): Promise<Partial<Run>> {
  await ctl.stage('updating-repository');
  await ensureClone(repo, input.token);
  await freshen(repo, input.token);
  await touchRepo(repo);
  await ctl.stage('selecting-files');
  const { files: paths, focus } = await scopeWithFocus(repo, input.scope, input.token);
  if (paths.length === 0) throw new TracelyError('NO_CANDIDATE_FILES', 'No supported source files in this scope.');
  const { findings: rules, flowFiles } = await staticFindings(repo, new Set(paths));
  // With a model, progress counts files the model has reviewed; without one, the rules already covered everything.
  if (!input.model || Date.now() > deadline) {
    await ctl.stage('analyzing', paths.length);
    return { findings: groupAndRank(rules), filesScanned: paths.length };
  }
  const req = {
    repoId: repo.repoId, symptom: RISK_PROMPT, model: input.model.name, provider: input.model.provider,
    apiKey: input.model.apiKey, allowRemote: input.model.allowRemote, maxRequestTokens: input.maxRequestTokens,
  };
  // Tests are the evidence for a finding, not the place bugs are hunted; reviewing them produced noise.
  const order = rankForModel(paths, rules, flowFiles, await recencyScores(repo.path)).map((r) => r.file).filter((f) => !isTestFile(f));
  const pass = await batchedReview(ctl, repo, req, order, { deadline, maxScanTokens: input.maxScanTokens, focus });
  // A cancelled scan returns what the review found so far, unchecked and at low confidence.
  const unchecked = (): SkepticResult => ({ findings: pass.findings.map(lowered), promptTokens: 0, verification: { checked: 0, confirmed: 0, rejected: 0 }, rejections: [] });
  const checked = isCancelled()
    ? unchecked()
    : await skepticPass(req, repo, pass.findings, pass.window).catch((err: unknown) => {
      if (isCancelError(err)) return unchecked();
      throw err;
    });
  if (isCancelled() && pass.coverage.stoppedBy === undefined) pass.coverage.stoppedBy = 'cancelled';
  const provenance = {
    repoId: repo.repoId, sha: (await buildMap(repo)).sha, source: repo.source, provider: input.model.provider.kind, model: input.model.name,
    local: isLocalProvider(input.model.provider), promptTokens: pass.promptTokens + checked.promptTokens, redactions: pass.redactions,
    coverage: pass.coverage, verification: checked.verification,
    startedAt: ctl.current().startedAt, finishedAt: now(),
  };
  return { findings: groupAndRank([...rules, ...checked.findings]), provenance, filesScanned: paths.length };
}

/** A broad risk scan: static rules over the whole scope, then (optionally) a batched model review of all of it. */
export async function startScan(input: ScanStart, emit: Emitter): Promise<{ runId: string }> {
  if (input.model) checkProvider({ model: input.model.name, provider: input.model.provider, apiKey: input.model.apiKey, allowRemote: input.model.allowRemote });
  const repo = await getRepo(input.repoId);
  const run: Run = {
    runId: newRunId('scan'), kind: 'scan', repoId: repo.repoId, symptom: describeScope(input.scope), model: input.model?.name ?? 'built-in rules',
    status: 'running', stage: 'queued', filesScanned: 0, findings: [], provenance: null, error: null, startedAt: now(), finishedAt: null,
  };
  await saveRun(run);
  const deadline = Date.now() + input.maxMinutes * 60_000;
  void execute(run, emit, (ctl) => scan(ctl, repo, input, deadline));
  return { runId: run.runId };
}
