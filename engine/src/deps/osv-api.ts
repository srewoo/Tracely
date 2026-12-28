import { z } from 'zod';
import { requestJson } from '../providers/http';
import { log } from '../log';
import { OsvVulnSchema, toAdvisory, type Advisory, type OsvVuln, type ParsedPackage } from './advisory';

/** GET when `body` is undefined, POST otherwise. Injectable so tests never touch the network. */
export type FetchJson = (url: string, body?: unknown) => Promise<unknown>;

const OSV = 'https://api.osv.dev/v1';
const BATCH = 1000;
const MAX_VULN_FETCHES = 200;
const CONCURRENCY = 5;

export const osvFetch = (signal?: AbortSignal): FetchJson => (url, body) =>
  requestJson(url, { method: body === undefined ? 'GET' : 'POST', body, timeoutMs: 30_000, retry: true, signal });

const BatchSchema = z.object({ results: z.array(z.object({ vulns: z.array(z.object({ id: z.string() })).optional() })) });

export const packageKey = (p: ParsedPackage): string => `${p.ecosystem}\0${p.name}\0${p.version}`;

async function queryBatches(pkgs: readonly ParsedPackage[], fetchJson: FetchJson): Promise<Map<string, string[]>> {
  const ids = new Map<string, string[]>();
  for (let i = 0; i < pkgs.length; i += BATCH) {
    const slice = pkgs.slice(i, i + BATCH);
    // Only name, ecosystem and version leave the machine.
    const queries = slice.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version }));
    const reply = BatchSchema.parse(await fetchJson(`${OSV}/querybatch`, { queries }));
    if (reply.results.length !== slice.length) throw new Error('OSV.dev returned an unexpected number of results.');
    slice.forEach((p, n) => {
      const found = reply.results[n]?.vulns?.map((v) => v.id) ?? [];
      if (found.length > 0) ids.set(packageKey(p), found);
    });
  }
  return ids;
}

async function fetchDetails(ids: readonly string[], fetchJson: FetchJson): Promise<Map<string, OsvVuln>> {
  const details = new Map<string, OsvVuln>();
  const queue = ids.slice(0, MAX_VULN_FETCHES);
  if (ids.length > queue.length) log('warn', `OSV.dev: ${ids.length - queue.length} advisories left without details (cap ${MAX_VULN_FETCHES})`);
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      try {
        details.set(id, OsvVulnSchema.parse(await fetchJson(`${OSV}/vulns/${encodeURIComponent(id)}`)));
      } catch (err) {
        // Cancellation must stop the scan; any other failure leaves a bare advisory rather than hiding the vulnerability.
        if (err instanceof Error && err.name === 'TracelyError' && 'code' in err && err.code === 'CANCELLED') throw err;
        log('warn', `OSV.dev: details for ${id} unavailable`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return details;
}

/** Vulnerabilities per distinct package, keyed by {@link packageKey}. Throws if the batch query itself fails. */
export async function lookupOsv(pkgs: readonly ParsedPackage[], fetchJson: FetchJson): Promise<Map<string, Advisory[]>> {
  const unique = [...new Map(pkgs.map((p) => [packageKey(p), p])).values()];
  const byPackage = await queryBatches(unique, fetchJson);
  const details = await fetchDetails([...new Set([...byPackage.values()].flat())], fetchJson);
  const out = new Map<string, Advisory[]>();
  for (const p of unique) {
    const ids = byPackage.get(packageKey(p));
    if (ids) out.set(packageKey(p), ids.map((id) => toAdvisory(details.get(id) ?? { id }, p)));
  }
  return out;
}
