import type { DependencyReport, Finding } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { log } from '../log';
import { readRepoText } from '../repo-read';
import type { DepPackage, Hit } from './advisory';
import { buildFindings } from './findings';
import { parseManifest } from './lockfiles';
import { discoverManifests } from './manifests';
import { lookupOsv, osvFetch, packageKey, type FetchJson } from './osv-api';

const MAX_REPORTED_MANIFESTS = 50;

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

/**
 * Checks the repository's dependencies for known vulnerabilities in the public OSV.dev database. Only
 * package names, ecosystems and versions are sent. A failed lookup is reported in `report.error`; it never
 * throws (except on cancellation).
 */
export async function checkDependencies(
  repoPath: string, inScope: (file: string) => boolean, opts: { signal?: AbortSignal | undefined; fetchJson?: FetchJson } = {},
): Promise<{ findings: Finding[]; report: DependencyReport }> {
  const manifests = await discoverManifests(repoPath, inScope);
  if (manifests.length === 0) return { findings: [], report: { status: 'none', sources: [], manifests: [], packages: 0, vulnerable: 0 } };
  const errors: string[] = [];
  const packages = await parseAll(repoPath, manifests, errors);
  const hits: Hit[] = [];
  let answered = false;
  if (packages.length > 0) {
    try {
      const found = await lookupOsv(packages, opts.fetchJson ?? osvFetch(opts.signal));
      for (const pkg of packages) for (const advisory of found.get(packageKey(pkg)) ?? []) hits.push({ pkg, advisory });
      answered = true;
    } catch (err) {
      if (isCancelError(err)) throw err;
      errors.push('The OSV.dev lookup failed. Check your connection and try again.');
      log('warn', 'OSV.dev lookup failed', err);
    }
  }
  const findings = await buildFindings(repoPath, hits);
  const distinct = new Set(packages.map(packageKey)).size;
  const error = errors.join(' ').slice(0, 500);
  log('info', `dependency check: ${distinct} packages, ${findings.length} vulnerable`);
  return {
    findings,
    report: {
      status: answered ? 'checked' : error ? 'failed' : 'none',
      sources: answered ? ['OSV.dev'] : [],
      manifests: manifests.slice(0, MAX_REPORTED_MANIFESTS),
      packages: distinct,
      vulnerable: findings.length,
      ...(error ? { error } : {}),
    },
  };
}
