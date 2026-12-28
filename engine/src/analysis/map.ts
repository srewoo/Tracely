import { openRepo, readHead } from '../git/repo';
import { changedFiles, newFiles } from '../git/worktree';
import { readText, stat } from '../platform/fs';
import { randomHex, sha1Hex } from '../platform/hash';
import { join } from '../platform/path';
import { RepoMapSchema, type Finding, type MappedFlow, type RepoMap, type RepoRecord, type Run } from '@tracely/shared';
import { isNotFound, writeJson } from '../fsutil';
import { log } from '../log';
import { tracelyHome } from '../paths';
import { applyLifecycle } from '../store/lifecycle';
import { listRuns, saveRun } from '../store/runs';
import { loadSuppressions } from '../store/suppressions';
import { dismissalFor, loadRepoConfig } from '../repo/config';
import { listSourceFiles, readSource, type SourceFile } from './files';
import { buildFlows, buildLibraryFlows, buildUiFlows, linkedCalls } from './flows';
import { clientCallsIn, type ClientCall } from './client-calls';
import { familyOf, loadParser, parse } from './parser';
import { mountsIn, routesIn, type ExtractedRoute, type Mount } from './routes';
import { applyMounts } from './route-mounts';
import { checkFile, type StaticIssue } from './rules';
import { definitionsIn, indexDefinitions, type Definition } from './symbols';
import { linkTests, isTestFile } from './tests';
import { saveSymbols } from '../investigate/symbol-rank';

const mapPath = (repoId: string): string => join(tracelyHome(), 'maps', `${repoId}.json`);
const MAX_EXCERPT = 12;
const MAX_CALLS = 1000;

/** HEAD plus a hash of uncommitted changes, so edits in a folder repository invalidate its map. */
export async function mapKey(repoPath: string): Promise<{ sha: string; key: string }> {
  const { sha } = await readHead(await openRepo(repoPath));
  const changed = (await changedFiles(repoPath)).map((f) => `${f.path} ${f.now}`);
  const added = await Promise.all((await newFiles(repoPath)).map(async (f) => {
    const info = await stat(join(repoPath, f)).catch(() => null);
    return `${f} ${info?.size} ${info?.mtimeMs}`;
  }));
  const state = [...changed, ...added].join('\n');
  return { sha, key: state ? `${sha}+${sha1Hex(state).slice(0, 12)}` : sha };
}

export async function cachedMap(repoId: string): Promise<RepoMap | null> {
  try {
    return RepoMapSchema.parse(JSON.parse(await readText(mapPath(repoId))));
  } catch (err) {
    if (!isNotFound(err)) log('warn', 'discarding unreadable repo map', err);
    return null;
  }
}

interface Scan { files: SourceFile[]; routes: ExtractedRoute[]; mounts: Mount[]; calls: ClientCall[]; defs: Definition[]; issues: StaticIssue[]; languages: Record<string, number> }

async function scanFiles(repoPath: string, paths: readonly string[]): Promise<Scan> {
  const scan: Scan = { files: [], routes: [], mounts: [], calls: [], defs: [], issues: [], languages: {} };
  await loadParser();
  for (const path of paths) {
    const file = await readSource(repoPath, path);
    if (!file) continue;
    const tree = await parse(file.lang, file.text).catch((err: unknown) => { log('warn', `parse failed: ${path}`, err); return null; });
    if (!tree) continue;
    try {
      scan.files.push(file);
      scan.languages[file.lang] = (scan.languages[file.lang] ?? 0) + 1;
      // Tests declare throwaway routes and discard errors on purpose; they'd drown out the app's own.
      const test = isTestFile(path);
      if (!test) {
        scan.routes.push(...routesIn(tree.root, path, file.lang));
        scan.mounts.push(...mountsIn(tree.root, path, file.lang));
      }
      if (!test && familyOf(file.lang) === 'js') scan.calls.push(...clientCallsIn(tree.root, path));
      scan.defs.push(...definitionsIn(tree.root, path, file.lang));
      if (!test) scan.issues.push(...checkFile(file, tree.root));
    } finally {
      tree.delete();
    }
  }
  scan.routes = applyMounts(scan.routes, scan.mounts);
  return scan;
}

function toFinding(issue: StaticIssue, index: number, files: ReadonlyMap<string, SourceFile>, flows: readonly MappedFlow[]): Finding {
  const lines = files.get(issue.file)?.text.split('\n') ?? [];
  const endLine = Math.min(issue.endLine, issue.line + MAX_EXCERPT - 1);
  const flow = flows.find((f) => f.steps.some((s) => s.file === issue.file));
  return {
    id: `s${index + 1}`, title: issue.title, summary: issue.summary, trigger: issue.trigger, severity: issue.severity,
    severityRationale: `Static rule ${issue.rule}.`, confidence: 'medium',
    confidenceRationale: 'A static rule found this pattern for certain; whether it breaks a user journey is not verified.',
    flow: { name: flow?.name ?? 'Static check', inferred: true, steps: flow?.steps ?? [] },
    evidence: [{ file: issue.file, startLine: issue.line, endLine, excerpt: lines.slice(issue.line - 1, endLine).join('\n'), type: 'static' }],
    verify: issue.verify, fixDirection: issue.fix, ...(issue.category ? { category: issue.category } : {}),
  };
}

async function saveStaticRun(repo: RepoRecord, findings: Finding[]): Promise<string> {
  const now = new Date().toISOString();
  const runId = `s-${Date.now().toString(36)}-${randomHex(3)}`;
  const history = (await listRuns(repo.repoId)).filter((r) => r.kind === 'static');
  const team = (await loadRepoConfig(repo.path)).config;
  const lifecycle = applyLifecycle(findings, history, await loadSuppressions(repo.repoId), (f) => dismissalFor(team, f) !== undefined);
  const run: Run = {
    runId, kind: 'static', repoId: repo.repoId, symptom: 'Static checks', model: 'built-in rules', status: 'done', stage: 'ready',
    filesScanned: 0, findings: lifecycle.findings, resolved: lifecycle.resolved, provenance: null, error: null, startedAt: now, finishedAt: now,
  };
  await saveRun(run);
  return runId;
}

/** Builds (or returns the cached) code map and static findings. No model is involved. */
export async function buildMap(repo: RepoRecord, force = false): Promise<RepoMap> {
  const { sha, key } = await mapKey(repo.path);
  const cached = await cachedMap(repo.repoId);
  if (cached && cached.key === key && !force) return cached;
  const { files: paths, truncated } = await listSourceFiles(repo.path);
  const scan = await scanFiles(repo.path, paths);
  const tests = linkTests(scan.files);
  const index = indexDefinitions(scan.defs);
  const flowSource = scan.routes.length > 0 ? 'routes' : scan.calls.length > 0 ? 'ui' : 'functions';
  const flows = flowSource === 'routes' ? buildFlows(scan.routes, index, tests, scan.calls, scan.defs)
    : flowSource === 'ui' ? buildUiFlows(scan.calls, scan.defs, index, tests)
      : buildLibraryFlows(scan.defs, index, tests);
  const clientCalls = { found: scan.calls.length, linked: linkedCalls(scan.routes, scan.calls) };
  const byPath = new Map(scan.files.map((f) => [f.path, f]));
  const findings = scan.issues.map((issue, i) => toFinding(issue, i, byPath, flows));
  const staticRunId = await saveStaticRun(repo, findings);
  const map: RepoMap = {
    repoId: repo.repoId, sha, key, builtAt: new Date().toISOString(), files: scan.files.length, languages: scan.languages,
    routes: scan.routes.map(({ inlineCalls: _inline, ...r }) => r), flows, flowSource, clientCalls, tests, staticRunId, truncated,
    calls: scan.calls.slice(0, MAX_CALLS).map(({ method, path, file, line }) => ({ method, path, file, line })),
  };
  await writeJson(mapPath(repo.repoId), map);
  // Kept beside the map, not in it: the panel loads the map, and only investigations need every name.
  await saveSymbols(repo.repoId, key, scan.defs).catch((err: unknown) => log('warn', 'could not save the symbol index', err));
  return map;
}
