import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { ContractReport, Finding, RepoMap, RepoRecord, Route } from '@tracely/shared';
import { cachedMap } from '../analysis/map';
import { methodMatch, pathMatch } from '../analysis/client-calls';
import { loadRepos } from '../repo/registry';
import { judgeCall, routeKey, type Verdict } from './contracts-match';

export interface ContractCall { readonly method: string; readonly path: string; readonly file: string; readonly line: number }

/** Where other repositories' routes come from; injectable so tests need no registry or disk cache. */
export interface ContractDeps {
  readonly loadRepos: () => Promise<RepoRecord[]>;
  readonly cachedMap: (repoId: string) => Promise<RepoMap | null>;
}
const defaultDeps: ContractDeps = { loadRepos, cachedMap };

interface Peer { readonly repo: RepoRecord; readonly map: RepoMap; readonly keys: ReadonlySet<string> }

const keysOf = (routes: readonly Route[]): Set<string> => new Set(routes.map((r) => routeKey(r.path)).filter((k): k is string => k !== undefined));

/** Best effort: the call's source line, or '' when the file is missing or outside the repository. */
async function excerptAt(repo: RepoRecord, file: string, line: number): Promise<string> {
  const root = resolve(repo.path);
  const full = resolve(root, file);
  if (!full.startsWith(root + sep)) return '';
  try {
    return ((await readFile(full, 'utf8')).split('\n')[line - 1] ?? '').trim().slice(0, 240);
  } catch {
    return '';
  }
}

const routeAt = (r: Route): string => `${r.method} ${r.path} (${r.file}:${r.line})`;

function describeProblem(call: ContractCall, peer: string, verdict: Exclude<Verdict, { kind: 'ok' }>): { title: string; summary: string; fix?: string } {
  const label = `${call.method.toUpperCase()} ${call.path}`;
  if (verdict.kind === 'method') {
    const title = `${label} is not served by ${peer} (it serves ${verdict.served.join(', ')})`;
    return { title, summary: `${title}. The path exists but not for this method, so the call will fail with 404 or 405.`, fix: `Use one of the methods ${peer} serves for this path (${verdict.served.join(', ')}), or add the missing route.` };
  }
  const title = `${label} has no matching route in ${peer}`;
  if (verdict.closest.length === 0) return { title, summary: `${title}.` };
  const list = verdict.closest.map(routeAt).join('; ');
  return { title, summary: `${title}. Closest routes in ${peer}: ${list}. The endpoint may have been renamed.`, fix: `Point the call at the renamed route (closest: ${verdict.closest[0]?.path ?? ''}) or restore the old route in ${peer}.` };
}

async function toFinding(repo: RepoRecord, call: ContractCall, peer: Peer, verdict: Exclude<Verdict, { kind: 'ok' }>, id: string): Promise<Finding> {
  const { title, summary, fix } = describeProblem(call, peer.repo.name, verdict);
  return {
    id, title, summary,
    trigger: 'Whenever this call runs',
    severity: 'high',
    severityRationale: 'The call is expected to fail at runtime (404/405) whenever the feature using it is exercised.',
    confidence: 'medium',
    confidenceRationale: `Routes are read from the code map of ${peer.repo.name} as of its last map (${peer.map.sha.slice(0, 7)}), so a route registered dynamically or behind a gateway rewrite can be missed.`,
    flow: { name: `Contract with ${peer.repo.name}`, inferred: true, steps: [] },
    evidence: [{ file: call.file, startLine: call.line, endLine: call.line, excerpt: await excerptAt(repo, call.file, call.line), type: 'static' }],
    verify: `Call the endpoint on a running ${peer.repo.name} or check its router; a gateway may rewrite the path.`,
    ...(fix ? { fixDirection: fix } : {}),
    category: 'contract',
  };
}

/** The single other repository a call targets, or undefined when it is local, external or ambiguous. */
function targetOf(call: ContractCall, own: readonly Route[], ownKeys: ReadonlySet<string>, peers: readonly Peer[]): Peer | undefined {
  const key = routeKey(call.path);
  if (!key || ownKeys.has(key)) return undefined;
  if (own.some((r) => pathMatch(call.path, r.path) > 0 && methodMatch(call.method.toUpperCase(), r.method.toUpperCase()))) return undefined;
  const owners = peers.filter((p) => p.keys.has(key));
  return owners.length === 1 ? owners[0] : undefined;
}

/** Checks this repository's frontend HTTP calls against the routes the user's other repositories serve. */
export async function checkContracts(
  repo: RepoRecord,
  calls: readonly ContractCall[],
  inScope: (file: string) => boolean,
  deps: ContractDeps = defaultDeps,
): Promise<{ findings: Finding[]; report: ContractReport }> {
  const mine = calls.filter((c) => inScope(c.file));
  const peers: Peer[] = [];
  const unmapped: string[] = [];
  let own: Route[] = [];
  for (const other of await deps.loadRepos()) {
    const map = await deps.cachedMap(other.repoId);
    if (other.repoId === repo.repoId) { own = map?.routes ?? []; continue; }
    if (map) peers.push({ repo: other, map, keys: keysOf(map.routes) });
    else unmapped.push(other.name);
  }
  const ownKeys = keysOf(own);
  const findings: Finding[] = [];
  let checked = 0;
  for (const call of mine) {
    const peer = targetOf(call, own, ownKeys, peers);
    if (!peer) continue;
    checked++;
    const verdict = judgeCall(call.method, call.path, peer.map.routes);
    if (verdict.kind !== 'ok') findings.push(await toFinding(repo, call, peer, verdict, `c${findings.length + 1}`));
  }
  return {
    findings,
    report: { calls: mine.length, checked, mismatched: findings.length, repos: peers.map((p) => p.repo.name).slice(0, 50), unmapped: unmapped.slice(0, 50) },
  };
}
