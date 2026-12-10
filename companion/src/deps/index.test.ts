import { describe, expect, it } from 'vitest';
import { checkDependencies } from './index';
import type { RunResult, ToolRunner } from './runner';
import { makeRepo } from '../../test/helpers';

const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': { version: '4.17.20' } } }, null, 2);
const missing: ToolRunner = async () => ({ code: null, stdout: '', missing: true });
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
    const r = await checkDependencies(repo, (f) => f === 'a.ts', { network: true }, { run: missing, fetchJson: fetcher() });
    expect(r.report).toEqual({ status: 'none', sources: [], manifests: [], packages: 0, vulnerable: 0 });
  });

  it('skips vendored lockfiles', async () => {
    const repo = makeRepo({ 'node_modules/x/package-lock.json': LOCK });
    expect((await checkDependencies(repo, all, { network: true }, { run: missing })).report.status).toBe('none');
  });

  it('fails with the setup hint when offline and no tool is installed', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const r = await checkDependencies(repo, all, { network: false }, { run: missing });
    expect(r.report).toMatchObject({ status: 'failed', sources: [], manifests: ['package-lock.json'], error: "Turn on the dependency check's online lookup, or install osv-scanner or govulncheck." });
  });

  it('queries OSV.dev with only names, versions and ecosystems', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const calls: string[] = [];
    const r = await checkDependencies(repo, all, { network: true }, { run: missing, fetchJson: fetcher(calls) });
    expect(r.report).toMatchObject({ status: 'checked', sources: ['OSV.dev'], packages: 1, vulnerable: 1 });
    expect(r.findings[0]).toMatchObject({ title: 'lodash 4.17.20 has a known vulnerability (CVE-2021-23337)', severity: 'high', fixDirection: 'Upgrade to 4.17.21 or later' });
    expect(calls[0]).toBe('POST https://api.osv.dev/v1/querybatch {"queries":[{"package":{"name":"lodash","ecosystem":"npm"},"version":"4.17.20"}]}');
  });

  it('reports a failed lookup without throwing', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const r = await checkDependencies(repo, all, { network: true }, { run: missing, fetchJson: async () => { throw new Error('boom'); } });
    expect(r.report.status).toBe('failed');
    expect(r.report.error).toContain('OSV.dev lookup failed');
  });

  it('keeps a finding with a bare advisory when one detail fetch fails', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const f = async (url: string): Promise<unknown> => {
      if (url.endsWith('/querybatch')) return { results: [{ vulns: [{ id: 'GHSA-x' }] }] };
      throw new Error('404');
    };
    const r = await checkDependencies(repo, all, { network: true }, { run: missing, fetchJson: f });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.severity).toBe('medium');
  });

  it('prefers osv-scanner over the online lookup and skips Go modules govulncheck covered', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK, 'svc/go.mod': 'module m\n\nrequire golang.org/x/text v0.3.5\n', 'svc/main.go': 'package main\nfunc main() { language.Parse() }\n' });
    const govulncheck = [
      { osv: { id: 'GO-1', summary: 'go vuln', database_specific: { severity: 'LOW' } } },
      { finding: { osv: 'GO-1', fixed_version: 'v0.3.7', trace: [
        { module: 'golang.org/x/text', version: 'v0.3.5', package: 'p', function: 'Parse', position: { filename: 'x.go', line: 1 } },
        { module: 'm', function: 'main', position: { filename: 'main.go', line: 2 } }] } },
    ].map((o) => JSON.stringify(o, null, 1)).join('\n');
    const scanner = { results: [
      { source: { path: `${repo}/package-lock.json` }, packages: [{ package: { name: 'lodash', version: '4.17.20', ecosystem: 'npm' }, groups: [{ ids: ['GHSA-1'], max_severity: '9.1' }], vulnerabilities: [{ id: 'GHSA-1', summary: 's' }] }] },
      { source: { path: `${repo}/svc/go.mod` }, packages: [{ package: { name: 'golang.org/x/text', version: '0.3.5', ecosystem: 'Go' }, groups: [], vulnerabilities: [{ id: 'GO-1', summary: 'dup' }] }] },
    ] };
    const run: ToolRunner = async (cmd): Promise<RunResult> => (cmd === 'govulncheck'
      ? { code: 0, stdout: govulncheck, missing: false }
      : { code: 1, stdout: JSON.stringify(scanner), missing: false });
    const r = await checkDependencies(repo, all, { network: false }, { run, fetchJson: async () => { throw new Error('no network'); } });
    expect(r.report).toMatchObject({ status: 'checked', sources: ['govulncheck', 'osv-scanner'], vulnerable: 2 });
    const go = r.findings.find((f) => f.title.startsWith('golang.org/x/text'));
    expect(go).toMatchObject({ confidence: 'high', fixDirection: 'Upgrade to 0.3.7 or later' });
    expect(go?.evidence.map((e) => e.file)).toEqual(['svc/go.mod', 'svc/main.go']);
    expect(r.findings.find((f) => f.title.startsWith('lodash'))).toMatchObject({ severity: 'critical', id: 'd1' });
  });

  it('falls back to osv-scanner v1 syntax when v2 is rejected', async () => {
    const repo = makeRepo({ 'package-lock.json': LOCK });
    const seen: string[] = [];
    const run: ToolRunner = async (_c, args) => {
      seen.push(args.join(' '));
      return args[0] === 'scan' ? { code: 127, stdout: 'unknown command', missing: false } : { code: 0, stdout: '{"results":[]}', missing: false };
    };
    const r = await checkDependencies(repo, all, { network: false }, { run });
    expect(seen[1]).toBe('--format json -r .');
    expect(r.report).toMatchObject({ status: 'checked', sources: ['osv-scanner'], vulnerable: 0 });
  });

  it('records a govulncheck failure but still answers from OSV.dev', async () => {
    const repo = makeRepo({ 'go.mod': 'module m\n\nrequire golang.org/x/text v0.3.5\n' });
    const run: ToolRunner = async (cmd) => (cmd === 'govulncheck' ? { code: 2, stdout: '', missing: false } : { code: null, stdout: '', missing: true });
    const r = await checkDependencies(repo, all, { network: true }, { run, fetchJson: async () => ({ results: [{}] }) });
    expect(r.report).toMatchObject({ status: 'checked', sources: ['OSV.dev'] });
    expect(r.report.error).toContain('govulncheck failed');
  });
});
