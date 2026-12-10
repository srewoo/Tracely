import { describe, expect, it } from 'vitest';
import type { Finding, Run } from '@tracely/shared';
import { escapeHtml, runToHtml } from './report-html';
import { remoteOf, sourceLinker } from './markdown';

const FINDING: Finding = {
  id: 'f1', title: 'Expired coupons still apply', summary: 'No expiry check.', trigger: 'Past expiresAt', severity: 'medium',
  severityRationale: '', confidence: 'medium', confidenceRationale: '', verify: 'Apply an expired coupon.',
  flow: { name: 'Checkout', inferred: true, steps: [{ label: 'applyCoupon', file: 'src/p.ts', line: 3 }] },
  evidence: [{ file: 'src/p.ts', startLine: 1, endLine: 2, excerpt: 'el.innerHTML = "<script>alert(1)</script>";', type: 'model-inferred' }],
};
const RUN: Run = {
  runId: 'r', repoId: 'abcdef012345', symptom: 'Risk scan · whole repository', kind: 'scan', model: 'qwen', status: 'done', stage: 'ready', filesScanned: 1,
  findings: [
    FINDING,
    { ...FINDING, id: 'f2', title: 'SQL built from <b>strings</b>', severity: 'critical', category: 'security' },
    { ...FINDING, id: 'f3', title: 'Suppressed one', suppressed: true },
    { ...FINDING, id: 'f4', title: 'Unconfirmed one', unconfirmed: true },
  ],
  error: null,
  provenance: { repoId: 'abcdef012345', sha: 'a1b2c3d4e5', source: 'clone', provider: 'ollama', model: 'qwen', local: true, startedAt: '', finishedAt: '' },
  startedAt: '2026-12-10T03:00:00.000Z', finishedAt: null,
};
const repo = { repoId: 'abcdef012345', source: 'clone' as const, name: 'shop', path: '/p', url: 'https://github.com/Acme/Shop.git', createdAt: '' };

describe('HTML report', () => {
  it('escapes finding text and quoted code, and forbids scripts with a CSP', () => {
    const html = runToHtml(RUN, repo);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('SQL built from &lt;b&gt;strings&lt;/b&gt;');
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"`);
  });

  it('lists findings worst first, leaves out suppressed and unconfirmed ones, and says how many were left out', () => {
    const html = runToHtml(RUN, repo);
    expect(html.indexOf('SQL built from')).toBeLessThan(html.indexOf('Expired coupons'));
    expect(html).not.toContain('Suppressed one');
    expect(html).not.toContain('Unconfirmed one');
    expect(html).toContain('1 finding the second review couldn&#39;t confirm is left out');
    expect(html).toMatch(/<li><b>1<\/b><span>Critical<\/span><\/li>/);
    expect(html).toContain('<span class="chip">Security</span>');
  });

  it('links evidence to the analyzed commit, and drops links that are not http(s)', () => {
    const html = runToHtml(RUN, repo, sourceLinker(remoteOf(repo), 'a1b2c3'));
    expect(html).toContain('href="https://github.com/acme/shop/blob/a1b2c3/src/p.ts#L1-L2"');
    const unsafe = runToHtml(RUN, repo, () => 'javascript:alert(1)');
    expect(unsafe).not.toContain('javascript:');
  });

  it('escapes every HTML-significant character', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });
});
