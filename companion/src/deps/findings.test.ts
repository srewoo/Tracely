import { describe, expect, it } from 'vitest';
import { compareVersions, severityFromScore, severityFromWord, toAdvisory, type Advisory, type DepPackage, type Hit } from './advisory';
import { buildFindings } from './findings';
import { makeRepo } from '../../test/helpers';

describe('advisory mapping', () => {
  it('maps GHSA words and CVSS scores to severities, defaulting to medium', () => {
    expect(['CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'x'].map(severityFromWord)).toEqual(['critical', 'high', 'medium', 'low', undefined]);
    expect([9.8, '7.0', 4, 0.1, 'n/a'].map(severityFromScore)).toEqual(['critical', 'high', 'medium', 'low', undefined]);
    expect(toAdvisory({ id: 'X' }, { name: 'a', version: '1', ecosystem: 'npm' }).severity).toBe('medium');
  });

  it('compares versions numerically and picks the nearest fix above the installed version', () => {
    expect(compareVersions('4.17.21', '4.9.0')).toBeGreaterThan(0);
    expect(compareVersions('v1.0', '1.0.0')).toBe(0);
    const adv = toAdvisory({ id: 'X', affected: [{ package: { name: 'a' }, ranges: [{ events: [{ fixed: '2.5.0' }, { fixed: '3.1.0' }, { fixed: '1.0.1' }] }] }] }, { name: 'a', version: '2.0.0', ecosystem: 'npm' });
    expect(adv.fixed).toBe('2.5.0');
  });
});

describe('buildFindings', () => {
  const pkg: DepPackage = { name: 'lodash', version: '4.17.20', ecosystem: 'npm', manifest: 'package-lock.json' };
  const adv = (id: string, severity: Advisory['severity'], extra: Partial<Advisory> = {}): Advisory => ({ id, aliases: [], summary: `sum ${id}`, severity, ...extra });
  const lock = '{\n  "packages": {\n    "node_modules/lodash": {\n      "version": "4.17.20"\n    }\n  }\n}\n';

  it('groups advisories per package, takes the max severity and points at the declaring line', async () => {
    const repo = makeRepo({ 'package-lock.json': lock });
    const hits: Hit[] = [
      { pkg, advisory: adv('GHSA-a', 'medium', { aliases: ['CVE-2021-1'], fixed: '4.17.21' }) },
      { pkg, advisory: adv('GHSA-b', 'critical', { fixed: '4.17.22' }) },
    ];
    const [f, ...rest] = await buildFindings(repo, hits);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ id: 'd1', category: 'dependency', severity: 'critical', confidence: 'medium', fixDirection: 'Upgrade to 4.17.22 or later' });
    expect(f?.title).toBe('lodash 4.17.20 has 2 known vulnerabilities (GHSA-b and 1 more)');
    expect(f?.summary).toContain('GHSA-b, GHSA-a');
    expect(f?.evidence).toEqual([{ file: 'package-lock.json', startLine: 3, endLine: 3, excerpt: '"node_modules/lodash": {', type: 'static' }]);
    expect(f?.flow).toEqual({ name: 'Dependencies', inferred: true, steps: [] });
  });

  it('titles a single advisory by CVE and falls back to line 1 when the file is missing', async () => {
    const [f] = await buildFindings(makeRepo({ 'a.txt': 'x' }), [{ pkg, advisory: adv('GHSA-a', 'high', { aliases: ['CVE-2021-23337'] }) }]);
    expect(f?.title).toBe('lodash 4.17.20 has a known vulnerability (CVE-2021-23337)');
    expect(f?.evidence[0]).toMatchObject({ startLine: 1, endLine: 1 });
    expect(f?.fixDirection).toBeUndefined();
  });

  it('gives called govulncheck findings high confidence and the call site as evidence', async () => {
    const repo = makeRepo({ 'go.mod': 'module m\n\nrequire golang.org/x/text v0.3.5\n', 'main.go': 'package main\nfunc main() { language.Parse("x") }\n' });
    const goPkg: DepPackage = { name: 'golang.org/x/text', version: '0.3.5', ecosystem: 'Go', manifest: 'go.mod' };
    const [f] = await buildFindings(repo, [{ pkg: goPkg, advisory: adv('GO-1', 'high'), called: { symbol: 'language.Parse', file: 'main.go', line: 2 } }]);
    expect(f?.confidence).toBe('high');
    expect(f?.confidenceRationale).toContain('main.go:2');
    expect(f?.evidence.map((e) => [e.file, e.startLine])).toEqual([['go.mod', 3], ['main.go', 2]]);
  });

  it('orders by severity and assigns stable ids', async () => {
    const other: DepPackage = { ...pkg, name: 'zed' };
    const out = await buildFindings(makeRepo({ 'package-lock.json': lock }), [{ pkg, advisory: adv('A', 'low') }, { pkg: other, advisory: adv('B', 'high') }]);
    expect(out.map((f) => [f.id, f.severity])).toEqual([['d1', 'high'], ['d2', 'low']]);
  });
});
