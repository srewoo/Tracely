import { dirname, join } from 'node:path';
import type { DependencyReport, Finding } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { log } from '../log';
import type { DepPackage, Hit, ParsedPackage } from './advisory';
import { buildFindings } from './findings';
import { parseGovulncheck } from './govulncheck';
import { parseManifest } from './lockfiles';
import { discoverManifests, isSkippedPath } from './manifests';
import { defaultFetchJson, lookupOsv, packageKey, type FetchJson } from './osv-api';
import { runOsvScanner } from './osv-scanner';
import { defaultRunner, type ToolRunner } from './runner';
import { readRepoText } from '../repo-read';

export interface DepsRuntime {
  readonly run: ToolRunner;
  readonly fetchJson: FetchJson;
}

const NO_SOURCE = "Turn on the dependency check's online lookup, or install osv-scanner or govulncheck.";
const MAX_REPORTED_MANIFESTS = 50;
const GOVULNCHECK_TIMEOUT_MS = 180_000;

interface Collected {
  readonly hits: Hit[];
  readonly sources: string[];
  readonly errors: string[];
}

async function parseAll(repoPath: string, manifests: readonly string[], errors: string[]): Promise<DepPackage[]> {
  const out: DepPackage[] = [];
  for (const manifest of manifests) {
    try {
      const text = await readRepoText(repoPath, manifest);
      if (text === null) throw new Error('not a file inside the repository');
      out.push(...parseManifest(manifest, text).map((p) => ({ ...p, manifest })));
    } catch {
      errors.push(`Could not read ${manifest}.`);
    }
  }
  return out;
}

/** Returns the go.mod files govulncheck answered for. */
async function runGovulncheck(repoPath: string, goMods: readonly string[], run: ToolRunner, c: Collected): Promise<Set<string>> {
  const covered = new Set<string>();
  for (const manifest of goMods) {
    const dir = join(repoPath, dirname(manifest));
    const r = await run('govulncheck', ['-json', './...'], dir, GOVULNCHECK_TIMEOUT_MS);
    if (r.missing) return covered;
    if (r.code !== 0) { c.errors.push(`govulncheck failed in ${dirname(manifest)} (exit ${r.code ?? 'timeout'}).`); continue; }
    c.hits.push(...parseGovulncheck(r.stdout, dir, manifest));
    covered.add(manifest);
  }
  if (covered.size > 0) c.sources.push('govulncheck');
  return covered;
}

/** True when osv-scanner answered. */
async function useOsvScanner(repoPath: string, inScope: (f: string) => boolean, covered: ReadonlySet<string>, run: ToolRunner, c: Collected, seen: Map<string, ParsedPackage>): Promise<boolean> {
  try {
    const result = await runOsvScanner(repoPath, run);
    if (!result) return false;
    const keep = (m: string): boolean => !covered.has(m) && !isSkippedPath(m) && inScope(m);
    c.hits.push(...result.hits.filter((h) => keep(h.pkg.manifest)));
    for (const p of result.packages.filter((x) => keep(x.manifest))) seen.set(packageKey(p), p);
    c.sources.push('osv-scanner');
    return true;
  } catch (err) {
    if (isCancelError(err)) throw err;
    c.errors.push(err instanceof Error ? err.message : 'osv-scanner failed.');
    return false;
  }
}

async function useOsvDev(pkgs: readonly DepPackage[], fetchJson: FetchJson, c: Collected): Promise<void> {
  try {
    const found = await lookupOsv(pkgs, fetchJson);
    for (const p of pkgs) for (const advisory of found.get(packageKey(p)) ?? []) c.hits.push({ pkg: p, advisory });
    c.sources.push('OSV.dev');
  } catch (err) {
    if (isCancelError(err)) throw err;
    c.errors.push('The OSV.dev lookup failed. Check your connection and try again.');
    log('warn', 'OSV.dev lookup failed', err);
  }
}

/**
 * Checks the repository's dependencies for known vulnerabilities. Sources, in order: govulncheck (Go,
 * symbol-level), osv-scanner (everything else), then OSV.dev when `network` is on and no tool answered.
 * One failing source is reported in `report.error`; it never throws (except on cancellation).
 */
export async function checkDependencies(
  repoPath: string,
  inScope: (file: string) => boolean,
  opts: { network: boolean },
  deps: Partial<DepsRuntime> = {},
): Promise<{ findings: Finding[]; report: DependencyReport }> {
  const run = deps.run ?? defaultRunner;
  const fetchJson = deps.fetchJson ?? defaultFetchJson;
  const manifests = await discoverManifests(repoPath, inScope);
  const empty: DependencyReport = { status: 'none', sources: [], manifests: [], packages: 0, vulnerable: 0 };
  if (manifests.length === 0) return { findings: [], report: empty };

  const c: Collected = { hits: [], sources: [], errors: [] };
  const own = await parseAll(repoPath, manifests, c.errors);
  const seen = new Map<string, ParsedPackage>(own.map((p) => [packageKey(p), p]));

  const covered = await runGovulncheck(repoPath, manifests.filter((m) => m.endsWith('go.mod')), run, c);
  const scanned = await useOsvScanner(repoPath, inScope, covered, run, c, seen);
  const remaining = own.filter((p) => !covered.has(p.manifest));
  if (!scanned && opts.network && remaining.length > 0) await useOsvDev(remaining, fetchJson, c);

  const findings = await buildFindings(repoPath, c.hits);
  const failed = c.sources.length === 0;
  const noError = failed && c.errors.length === 0;
  const nothingToCheck = noError && opts.network && remaining.length === 0;
  const error = noError && !nothingToCheck ? NO_SOURCE : c.errors.join(' ').slice(0, 500) || undefined;
  log('info', `dependency check: ${seen.size} packages, ${findings.length} vulnerable, sources ${c.sources.join(',') || 'none'}`);
  return {
    findings,
    report: {
      status: nothingToCheck ? 'none' : failed ? 'failed' : 'checked',
      sources: c.sources,
      manifests: manifests.slice(0, MAX_REPORTED_MANIFESTS),
      packages: seen.size,
      vulnerable: findings.length,
      ...(error ? { error } : {}),
    },
  };
}
