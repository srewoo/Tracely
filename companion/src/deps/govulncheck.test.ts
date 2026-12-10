import { describe, expect, it } from 'vitest';
import { parseGovulncheck, splitJsonStream } from './govulncheck';
import { parseOsvScanner } from './osv-scanner';

const osv = { osv: { id: 'GO-2021-0113', aliases: ['CVE-2021-38561'], summary: 'Out-of-bounds read in golang.org/x/text', database_specific: { severity: 'HIGH' } } };
const stream = [
  { config: { protocol_version: 'v1.0.0' } },
  osv,
  { finding: { osv: 'GO-2021-0113', fixed_version: 'v0.3.7', trace: [{ module: 'golang.org/x/text', version: 'v0.3.5', package: 'golang.org/x/text/language' }] } },
  { finding: { osv: 'GO-2021-0113', fixed_version: 'v0.3.7', trace: [
    { module: 'golang.org/x/text', version: 'v0.3.5', package: 'golang.org/x/text/language', function: 'Parse', position: { filename: '/x/text/language/parse.go', line: 5 } },
    { module: 'example.com/app', package: 'example.com/app', function: 'main', position: { filename: '/repo/svc/main.go', line: 12 } },
  ] } },
];
const pretty = stream.map((o) => JSON.stringify(o, null, 2)).join('\n');

describe('govulncheck parser', () => {
  it('splits concatenated pretty-printed objects, ignoring braces inside strings', () => {
    expect(splitJsonStream('{"a":"}{"}\n{\n "b": {"c": 1}\n}')).toEqual(['{"a":"}{"}', '{\n "b": {"c": 1}\n}']);
  });

  it('reports only called vulnerabilities, with the calling position relative to the repo', () => {
    const hits = parseGovulncheck(pretty, '/repo/svc', 'svc/go.mod');
    expect(hits).toHaveLength(1);
    const [hit] = hits;
    expect(hit?.pkg).toMatchObject({ name: 'golang.org/x/text', version: '0.3.5', ecosystem: 'Go', manifest: 'svc/go.mod' });
    expect(hit?.advisory).toMatchObject({ id: 'GO-2021-0113', severity: 'high', fixed: '0.3.7' });
    expect(hit?.called).toEqual({ symbol: 'golang.org/x/text/language.Parse', file: 'svc/main.go', line: 12 });
  });

  it('ignores package-level findings and garbage', () => {
    const noCall = [osv, stream[2]].map((o) => JSON.stringify(o)).join('\n') + '\n{"weird":1}';
    expect(parseGovulncheck(noCall, '/repo', 'go.mod')).toEqual([]);
  });
});

describe('osv-scanner mapper', () => {
  const output = { results: [
    { source: { path: '/repo/web/package-lock.json', type: 'lockfile' }, packages: [
      { package: { name: 'lodash', version: '4.17.20', ecosystem: 'npm' },
        groups: [{ ids: ['GHSA-1'], max_severity: '7.2' }, { ids: ['GHSA-2'], max_severity: '5.3' }],
        vulnerabilities: [
          { id: 'GHSA-1', summary: 'bad', aliases: ['CVE-1'], affected: [{ package: { name: 'lodash' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }] },
          { id: 'GHSA-2', summary: 'meh' },
        ] },
      { package: { name: 'safe', version: '1.0.0', ecosystem: 'npm' } },
    ] },
    { source: { path: '/elsewhere/package-lock.json' }, packages: [] },
  ] };

  it('maps repo-relative paths, severity from score, fixed versions, and all packages', () => {
    const r = parseOsvScanner(JSON.stringify(output), '/repo');
    expect(r.packages.map((p) => `${p.manifest}:${p.name}`)).toEqual(['web/package-lock.json:lodash', 'web/package-lock.json:safe']);
    expect(r.hits.map((h) => [h.advisory.id, h.advisory.severity, h.advisory.fixed])).toEqual([['GHSA-1', 'high', '4.17.21'], ['GHSA-2', 'medium', undefined]]);
  });

  it('throws on non-JSON output', () => {
    expect(() => parseOsvScanner('usage: ...', '/repo')).toThrow();
  });
});
