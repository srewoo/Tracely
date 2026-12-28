import { TracelyError, checksWithDefaults, type ChecksReport, type EngineRequest, type Finding, type RepoMap, type RepoRecord, type Run } from '@tracely/shared';
import { buildMap } from '../analysis/map';
import type { Emitter } from '../host/dispatch';
import { execute, newRunId, now, type RunControl } from '../investigate/controller';
import { checkProvider, checkReviewModel } from '../investigate/model-pass';
import type { RemoteOptions } from '../git/remote';
import { withFrozenFiles } from '../git/worktree';
import { ensureClone } from '../repo/connect';
import { freshen, touchRepo } from '../repo/maintenance';
import { getRepo } from '../repo/registry';
import { getRun, saveRun } from '../store/runs';
import { isTestFile } from '../analysis/tests';
import { describeScope, scopeWithFocus } from './scope';
import { groupAndRank } from './dedupe';
import { riskRanking } from './risk';
import { loadRepoConfig } from '../repo/config';
import { runChecks } from './checks';
import { markUntested, testGaps } from './test-gaps';
import { modelReview } from './model-review';

type ScanStart = EngineRequest<'scan.start'>;


/** The map's rule findings in scope, and the files on mapped flows. Performance rule hits only when that check is on. */
async function staticFindings(map: RepoMap, inScope: ReadonlySet<string>, performance: boolean): Promise<{ findings: Finding[]; flowFiles: Set<string> }> {
  const staticRun = map.staticRunId ? await getRun(map.staticRunId).catch(() => null) : null;
  const findings = (staticRun?.findings ?? [])
    .filter((f) => inScope.has(f.evidence[0]?.file ?? '') && (performance || f.category !== 'performance'))
    .map(({ review: _review, lifecycle: _lifecycle, suppressed: _suppressed, fingerprint: _fp, ...f }) => f);
  const flowFiles = new Set(map.flows.flatMap((f) => f.steps.map((s) => s.file)).filter((f) => inScope.has(f)));
  return { findings, flowFiles };
}

export { rankForModel } from './model-review';

async function scan(ctl: RunControl, repo: RepoRecord, input: ScanStart, deadline: number): Promise<Partial<Run>> {
  const remote = { token: input.token, signal: ctl.signal };
  await ctl.stage('updating-repository');
  await ensureClone(repo, remote);
  await freshen(repo, remote);
  await touchRepo(repo);
  return withFrozenFiles(repo.path, () => scanFiles(ctl, repo, input, deadline, remote));
}

async function scanFiles(ctl: RunControl, repo: RepoRecord, input: ScanStart, deadline: number, remote: RemoteOptions): Promise<Partial<Run>> {
  await ctl.stage('selecting-files');
  const { files: paths, focus, inScope } = await scopeWithFocus(repo, input.scope, remote);
  const checks = checksWithDefaults(input.checks);
  const map = await buildMap(repo);
  const extra = await runChecks(repo, checks, map, inScope, ctl.signal);
  if (paths.length === 0 && extra.findings.length === 0 && !hasCheckedFiles(extra.report)) throw new TracelyError('NO_CANDIDATE_FILES', 'No supported source files in this scope.');
  const { findings: rules, flowFiles } = await staticFindings(map, new Set(paths), checks.performance);
  if (checks.performance) extra.report.performance = { ruleFindings: rules.filter((f) => f.category === 'performance').length };
  const team = await loadRepoConfig(repo.path);
  const repoConfig = team.status === 'none' ? {} : { repoConfig: { status: team.status, rules: team.config.dismissed.length, ...(team.error ? { error: team.error } : {}) } };
  const base = { scope: input.scope, checks, report: extra.report, ...repoConfig };
  // Tests are the evidence for a finding, not the place bugs are hunted; reviewing them produced noise.
  const sources = paths.filter((f) => !isTestFile(f));
  const risk = input.model || checks.tests ? await riskRanking(repo.path, sources) : null;
  const gaps = checks.tests && risk ? testGaps(map.tests, paths, risk.scores) : null;
  if (gaps) extra.report.tests = gaps.report;
  const finish = (found: readonly Finding[]): Finding[] => {
    const all = groupAndRank([...rules, ...extra.findings, ...found]);
    return gaps ? markUntested(all, gaps.untested, gaps.report.testFiles) : all;
  };
  // The outcome is final once dismissed findings are known (controller.execute); this is the starting point.
  // With a model, progress counts files the model has reviewed; without one, the rules already covered everything.
  if (!input.model || !risk || Date.now() > deadline) {
    await ctl.stage('analyzing', paths.length);
    return { findings: finish([]), filesScanned: paths.length, scan: { outcome: 'rules-only', ...base } };
  }
  const review = await modelReview(ctl, repo, { ...input, model: input.model }, deadline, { sources, rules, flowFiles, risk, focus, sha: map.sha, performance: checks.performance });
  const scanReport = { outcome: 'clean' as const, ranking: { history: risk.history, commits: risk.commits }, ...base, ...review.report };
  return { findings: finish(review.findings), provenance: review.provenance, scan: scanReport, filesScanned: paths.length };
}

/** Whether a check looked at any file, so a scope with no source code but a Dockerfile or lockfile still scans. */
function hasCheckedFiles(report: ChecksReport): boolean {
  const infra = report.infra;
  return (infra !== undefined && infra.dockerfiles + infra.kubernetes + infra.migrations > 0) || (report.dependencies !== undefined && report.dependencies.status !== 'none');
}

/** A broad risk scan: static rules over the whole scope, then (optionally) a batched model review of all of it. */
export async function startScan(input: ScanStart, emit: Emitter): Promise<{ runId: string }> {
  if (input.model) checkProvider({ model: input.model.name, provider: input.model.provider, apiKey: input.model.apiKey, allowRemote: input.model.allowRemote });
  if (input.model) checkReviewModel(input.reviewModel);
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
