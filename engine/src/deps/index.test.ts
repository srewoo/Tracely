import { describe, expect, it } from 'vitest';
import { TracelyError } from '@tracely/shared';
import { checkDependencies } from './index';
import { makeRepo } from '../../test/helpers';

const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': { version: '4.17.20' } } }, null, 2);
const all = (): boolean => true;
const fetcher = (calls: string[] = []) => async (url: string, body?: unknown): Promise<unknown> => {
  calls.push(`${body === undefined ? 'GET' : 'POST'} ${url} ${JSON.stringify(body ?? '')}`);
  if (url.endsWith('/querybatch')) return { results: [{ vulns: [{ id: 'GHSA-35jh-r3h4-6jhm' }] }] };
  return { id: 'GHSA-35jh-r3h4-6jhm', summary: 'Command Injection in lodash', aliases: ['CVE-2021-23337'], database_specific: { severity: 'HIGH' },
    affected: [{ package: { name: 'lodash' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }] };
};

describe('checkDependencies', () => {
  it('reports none when there are no manifests in scope', async () => {
    const repo = makeRepo({ 'a.ts': 'x', 'package-lock.json': LOCK });
    const r = await checkDependencies(repo, (f) => f === 'a.ts', { fetchJson: fetcher() });
    expect(r.report).toEqual({ status: 'none', sources: [], manifests: [], packages: 0, vulnerable: 0 });
  });

  it('skips vendored lockfiles', async () => {
    const repo = makeRepo({ 'node_modules/x/package-lock.json': LOCK });
    expect((await checkDependencies(repo, all)).report.status).toBe('none');
  });

  it('queries OSV.dev with only names, versions and ecosystems', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const calls: string[] = [];
    const r = await checkDependencies(repo, all, { fetchJson: fetcher(calls) });
    expect(r.report).toMatchObject({ status: 'checked', sources: ['OSV.dev'], packages: 1, vulnerable: 1 });
    expect(r.findings[0]).toMatchObject({ title: 'lodash 4.17.20 has a known vulnerability (CVE-2021-23337)', severity: 'high', fixDirection: 'Upgrade to 4.17.21 or later' });
    expect(calls[0]).toBe('POST https://api.osv.dev/v1/querybatch {"queries":[{"package":{"name":"lodash","ecosystem":"npm"},"version":"4.17.20"}]}');
  });

  it('reports a failed lookup without throwing', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const r = await checkDependencies(repo, all, { fetchJson: async () => { throw new Error('boom'); } });
    expect(r.report.status).toBe('failed');
    expect(r.report.error).toContain('OSV.dev lookup failed');
  });

  it('keeps a finding with a bare advisory when one detail fetch fails', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const f = async (url: string): Promise<unknown> => {
      if (url.endsWith('/querybatch')) return { results: [{ vulns: [{ id: 'GHSA-x' }] }] };
      throw new Error('404');
    };
    const r = await checkDependencies(repo, all, { fetchJson: f });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.severity).toBe('medium');
  });

  it('passes a cancellation on instead of reporting a failed lookup', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const stopped = checkDependencies(repo, all, { fetchJson: async () => { throw new TracelyError('CANCELLED'); } });
    await expect(stopped).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});
