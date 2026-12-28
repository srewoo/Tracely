import type { ChecksReport, Finding, RepoMap, RepoRecord, ScanChecks } from '@tracely/shared';
import { listRepoFiles } from '../analysis/files';
import { isCancelError } from '../cancel';
import { checkDependencies } from '../deps';
import { checkInfra } from '../infra';
import { log } from '../log';
import { checkContracts } from './contracts';

export interface ChecksResult {
  readonly findings: Finding[];
  readonly report: ChecksReport;
}

/** One check failing (a tool crashing, a network error) must not fail the scan: it is logged and left out. */
async function guarded<T>(name: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (err) {
    if (isCancelError(err)) throw err;
    log('warn', `the ${name} check failed; continuing without it`, err);
    return null;
  }
}

/** Ids are unique per run; each check numbers its own, so prefix them by check. */
const prefixed = (prefix: string, findings: readonly Finding[]): Finding[] => findings.map((f) => ({ ...f, id: `${prefix}${f.id}` }));

/**
 * The checks a scan runs beside the bug review: dependencies, infrastructure files, and contracts with
 * other repositories. Performance rule hits and test gaps come from the code map and ranking instead.
 */
export async function runChecks(repo: RepoRecord, checks: Required<ScanChecks>, map: RepoMap, inScope: (file: string) => boolean, signal?: AbortSignal): Promise<ChecksResult> {
  const findings: Finding[] = [];
  const report: ChecksReport = {};
  if (checks.infra) {
    const files = (await listRepoFiles(repo.path)).filter(inScope);
    const infra = await guarded('infrastructure', () => checkInfra(repo.path, files));
    if (infra) { findings.push(...prefixed('x', infra.findings)); report.infra = infra.report; }
  }
  if (checks.dependencies) {
    const deps = await guarded('dependency', () => checkDependencies(repo.path, inScope, { signal }));
    if (deps) { findings.push(...prefixed('x', deps.findings)); report.dependencies = deps.report; }
  }
  if (checks.contracts && (map.calls?.length ?? 0) > 0) {
    const contracts = await guarded('contract', () => checkContracts(repo, map.calls ?? [], inScope));
    if (contracts) { findings.push(...prefixed('x', contracts.findings)); report.contracts = contracts.report; }
  }
  return { findings, report };
}
