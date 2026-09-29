import { describe, expect, it } from 'vitest';
import type { Finding, Run } from '@tracely/shared';
import { findingToMarkdown, remoteOf, runToJson, runToMarkdown, sourceLinker } from './markdown';

const FINDING: Finding = {
  id: 'f1', title: 'Expired coupons still apply', summary: 'No expiry check.', trigger: 'Past expiresAt', severity: 'high',
  severityRationale: '', confidence: 'medium', confidenceRationale: '', verify: 'Apply an expired coupon.',
  flow: { name: 'Checkout', inferred: true, steps: [{ label: 'applyCoupon', file: 'src/p.ts', line: 3 }] },
  evidence: [{ file: 'src/p.ts', startLine: 1, endLine: 2, excerpt: 'const a = `x`;\n```', type: 'model-inferred' }],
};
const RUN: Run = {
  runId: 'r', repoId: 'abcdef012345', symptom: 'Coupon bug', model: 'qwen', status: 'done', stage: 'ready', filesScanned: 1,
  findings: [FINDING, { ...FINDING, id: 'f2', title: 'Hidden one', suppressed: true }], error: null,
  provenance: { repoId: 'abcdef012345', sha: 'a1b2c3d4e5', source: 'clone', provider: 'ollama', model: 'qwen', local: true, startedAt: '', finishedAt: '' },
  startedAt: '', finishedAt: null,
};

describe('markdown export', () => {
  it('renders a finding with a fence longer than any backticks in the excerpt', () => {
    const md = findingToMarkdown(FINDING, RUN, undefined);
    expect(md).toContain('### Expired coupons still apply');
    expect(md).toContain('1. applyCoupon — `src/p.ts:3`');
    expect(md).toContain('````\nconst a = `x`;\n```\n````');
    expect(md).toContain('a1b2c3d · qwen (Ollama, local)');
  });

  it('leaves suppressed findings out of the report', () => {
    const md = runToMarkdown(RUN, undefined);
    expect(md).toContain('1 candidate cause.');
    expect(md).not.toContain('Hidden one');
  });

  it('exports a "works as intended" answer when there are no findings', () => {
    const md = runToMarkdown({ ...RUN, findings: [], answer: { explanation: 'encodeurl already escapes it.', evidence: [{ file: 'lib/response.js', startLine: 796, endLine: 797, excerpt: 'loc = encodeUrl(loc)', type: 'model-inferred' }] } }, undefined);
    expect(md).toContain('## Works as intended (model-inferred)');
    expect(md).toContain('encodeurl already escapes it.');
    expect(md).toContain('`lib/response.js:796-797`');
  });
});

describe('source links and JSON export', () => {
  const repo = { repoId: 'abcdef012345', source: 'clone' as const, name: 'shop', path: '/p', url: 'https://github.com/Acme/Shop.git', createdAt: '' };

  it('links evidence to the analyzed commit on GitHub and GitLab', () => {
    const gh = sourceLinker(remoteOf(repo), 'a1b2c3');
    expect(gh('src/p.ts', 1, 2)).toBe('https://github.com/acme/shop/blob/a1b2c3/src/p.ts#L1-L2');
    const gl = sourceLinker(remoteOf({ ...repo, url: 'git@git.acme.io:team/shop.git' }, 'git.acme.io'), 'a1b2c3');
    expect(gl('src/p.ts', 7)).toBe('https://git.acme.io/team/shop/-/blob/a1b2c3/src/p.ts#L7');
    expect(remoteOf({ ...repo, url: 'https://example.com/x/y.git' })).toBeNull();
    expect(findingToMarkdown(FINDING, RUN, repo, gh)).toContain('[`src/p.ts:1-2`](https://github.com/acme/shop/blob/a1b2c3/src/p.ts#L1-L2)');
  });

  it('exports the run as JSON without the local checkout path', () => {
    const data = JSON.parse(runToJson(RUN, repo)) as Record<string, unknown>;
    expect(data).toMatchObject({ tracely: 1, runId: 'r', repository: { name: 'shop', url: repo.url } });
    expect((data.findings as unknown[]).length).toBe(2);
    expect(JSON.stringify(data)).not.toContain('"/p"');
  });
});
