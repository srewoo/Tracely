import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RepoMap, RepoRecord, Route } from '@tracely/shared';
import { describe, expect, it } from 'vitest';
import { checkContracts, type ContractDeps } from './contracts';

const rec = (repoId: string, name: string, path = '/nonexistent'): RepoRecord => ({ repoId, source: 'folder', name, path, createdAt: '2026-01-01' });
const route = (method: string, path: string, file = 'src/routes.ts', line = 10): Route => ({ method, path, framework: 'express', file, line });
const mapOf = (repoId: string, routes: Route[]): RepoMap => ({
  repoId, sha: 'abcdef1234567', key: 'k', builtAt: '', files: 1, languages: {}, routes, flows: [], tests: [], staticRunId: null, semgrep: 'not-installed', truncated: false,
});
const call = (method: string, path: string, file = 'web/app.ts', line = 3) => ({ method, path, file, line });
const depsFor = (repos: RepoRecord[], maps: Record<string, Route[]>): ContractDeps => ({
  loadRepos: async () => repos,
  cachedMap: async (id) => (maps[id] ? mapOf(id, maps[id]) : null),
});

const web = rec('web', 'storefront');
const orders = rec('orders', 'orders-svc');
const all = [web, orders];
const inScope = (): boolean => true;

describe('checkContracts', () => {
  it('accepts a client that adds the /api prefix through a base URL', async () => {
    const d = depsFor(all, { web: [], orders: [route('POST', '/api/users/login'), route('GET', '/api/orders')] });
    const { findings, report } = await checkContracts(web, [call('POST', '/users/login'), call('GET', '/orders')], inScope, d);
    expect(findings).toEqual([]);
    expect(report.checked).toBe(2);
  });

  it('accepts a call served by exactly one other repo', async () => {
    const d = depsFor(all, { web: [], orders: [route('GET', '/api/orders/:id')] });
    const { findings, report } = await checkContracts(web, [call('GET', '/api/orders/:param')], inScope, d);
    expect(findings).toEqual([]);
    expect(report).toEqual({ calls: 1, checked: 1, mismatched: 0, repos: ['orders-svc'], unmapped: [] });
  });

  it('flags a method the route does not serve, listing the served methods', async () => {
    const d = depsFor(all, { web: [], orders: [route('GET', '/api/orders/:id'), route('DELETE', '/api/orders/:id')] });
    const { findings, report } = await checkContracts(web, [call('POST', '/api/orders/:param')], inScope, d);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ id: 'c1', severity: 'high', confidence: 'medium', category: 'contract', trigger: 'Whenever this call runs' });
    expect(findings[0]?.title).toBe('POST /api/orders/:param is not served by orders-svc (it serves GET, DELETE)');
    expect(findings[0]?.flow).toEqual({ name: 'Contract with orders-svc', inferred: true, steps: [] });
    expect(findings[0]?.confidenceRationale).toContain('abcdef1');
    expect(findings[0]?.evidence[0]).toMatchObject({ file: 'web/app.ts', startLine: 3, type: 'static' });
    expect(report.mismatched).toBe(1);
  });

  it('flags a renamed path and suggests the closest routes with their location', async () => {
    const d = depsFor(all, { web: [], orders: [route('GET', '/api/orders/list', 'src/o.ts', 7), route('POST', '/api/orders/create'), route('GET', '/api/health')] });
    const { findings } = await checkContracts(web, [call('GET', '/api/orders/all')], inScope, d);
    expect(findings[0]?.title).toBe('GET /api/orders/all has no matching route in orders-svc');
    expect(findings[0]?.summary).toContain('GET /api/orders/list (src/o.ts:7)');
    expect(findings[0]?.summary).not.toContain('/api/health');
    expect(findings[0]?.fixDirection).toBeDefined();
  });

  it('does not flag calls to external APIs', async () => {
    const d = depsFor(all, { web: [], orders: [route('GET', '/orders')] });
    const { findings, report } = await checkContracts(web, [call('GET', '/maps/geocode'), call('GET', '/:param')], inScope, d);
    expect(findings).toEqual([]);
    expect(report.checked).toBe(0);
  });

  it('skips calls the repo serves itself', async () => {
    const d = depsFor(all, { web: [route('GET', '/api/orders/:id')], orders: [route('GET', '/api/orders/:id')] });
    const { report } = await checkContracts(web, [call('GET', '/api/orders/:param')], inScope, d);
    expect(report.checked).toBe(0);
  });

  it('does not check a first segment shared by two other repos', async () => {
    const billing = rec('billing', 'billing-svc');
    const d = depsFor([web, orders, billing], { web: [], orders: [route('GET', '/orders')], billing: [route('GET', '/orders/invoice')] });
    const { findings, report } = await checkContracts(web, [call('POST', '/orders/nope')], inScope, d);
    expect(findings).toEqual([]);
    expect(report).toMatchObject({ checked: 0, repos: ['orders-svc', 'billing-svc'] });
  });

  it('reports repos without a cached map', async () => {
    const d = depsFor([web, orders, rec('x', 'legacy')], { web: [], orders: [route('GET', '/orders')] });
    const { report } = await checkContracts(web, [], inScope, d);
    expect(report.unmapped).toEqual(['legacy']);
    expect(report.repos).toEqual(['orders-svc']);
  });

  it('treats generic prefixes and unseen mount prefixes as served', async () => {
    const d = depsFor(all, { web: [], orders: [route('GET', '/orders/:id'), route('POST', '/orders')] });
    const { findings, report } = await checkContracts(web, [call('GET', '/api/v1/orders/:param'), call('POST', '/api/v1/orders')], inScope, d);
    expect(findings).toEqual([]);
    expect(report.checked).toBe(2);
  });

  it('counts only in-scope calls and numbers findings in order', async () => {
    const d = depsFor(all, { web: [], orders: [route('GET', '/orders')] });
    const calls = [call('GET', '/orders/a/b/c/d', 'web/a.ts'), call('PUT', '/orders', 'web/b.ts'), call('PUT', '/orders', 'skip/c.ts')];
    const { findings, report } = await checkContracts(web, calls, (f) => !f.startsWith('skip/'), d);
    expect(report.calls).toBe(2);
    expect(findings.map((f) => f.id)).toEqual(['c1', 'c2']);
  });

  it('reads the call line as the excerpt, and tolerates a missing file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'contracts-'));
    mkdirSync(join(dir, 'web'));
    writeFileSync(join(dir, 'web/app.ts'), 'a\nb\n  fetch("/orders/x", { method: "POST" });\n');
    const repo = rec('web', 'storefront', dir);
    const d = depsFor([repo, orders], { web: [], orders: [route('GET', '/orders')] });
    const { findings } = await checkContracts(repo, [call('POST', '/orders'), call('POST', '/orders', 'gone.ts', 1), call('POST', '/orders', '../../etc/passwd', 1)], inScope, d);
    expect(findings.map((f) => f.evidence[0]?.excerpt)).toEqual(['fetch("/orders/x", { method: "POST" });', '', '']);
  });
});
