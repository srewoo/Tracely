import { describe, expect, it } from 'vitest';
import type { Finding, Run } from '@tracely/shared';
import { findingToJira, issueTitle, newIssueUrl } from './share';

const FINDING: Finding = {
  id: 'f1', title: 'Expired coupons still apply', summary: 'No [expiry] check for *all* users.', trigger: 'Past expiresAt', severity: 'high',
  severityRationale: '', confidence: 'medium', confidenceRationale: '', verify: 'Apply an expired coupon.',
  flow: { name: 'Checkout', inferred: true, steps: [{ label: 'applyCoupon', file: 'src/p.ts', line: 3 }] },
  evidence: [{ file: 'src/p.ts', startLine: 1, endLine: 2, excerpt: 'if (x) {noformat} y', type: 'model-inferred' }],
};
const RUN = { runId: 'r', repoId: 'abcdef012345', symptom: 's', model: 'qwen', status: 'done', stage: 'ready', filesScanned: 1, findings: [FINDING], error: null, provenance: null, startedAt: '', finishedAt: null } as Run;
const GH = { kind: 'github' as const, web: 'https://github.com/acme/shop' };

describe('sharing', () => {
  it('builds prefilled new-issue links for GitHub and GitLab, and none for Bitbucket', () => {
    const gh = new URL(newIssueUrl(GH, issueTitle(FINDING), 'body') ?? '');
    expect(gh.pathname).toBe('/acme/shop/issues/new');
    expect(gh.searchParams.get('title')).toBe('[High] Expired coupons still apply');
    const gl = new URL(newIssueUrl({ kind: 'gitlab', web: 'https://gitlab.com/t/s' }, 't', 'b') ?? '');
    expect(gl.pathname).toBe('/t/s/-/issues/new');
    expect(gl.searchParams.get('issue[description]')).toBe('b');
    expect(newIssueUrl({ kind: 'bitbucket', web: 'https://bitbucket.org/w/r' }, 't', 'b')).toBeUndefined();
  });

  it('truncates a long body so the link stays under host URL limits', () => {
    const url = newIssueUrl(GH, 't', 'é'.repeat(20_000)) ?? '';
    expect(url.length).toBeLessThan(8000);
    expect(new URL(url).searchParams.get('body')).toMatch(/Truncated to fit a link/);
  });

  it('renders Jira wiki markup with model text escaped and code kept intact', () => {
    const wiki = findingToJira(FINDING, RUN, undefined, (f, a) => `https://x/${f}#L${a}`);
    expect(wiki).toContain('No \\[expiry\\] check for \\*all\\* users.');
    expect(wiki).toContain('[src/p.ts:1\\-2|https://x/src/p.ts#L1]');
    expect(wiki).toContain('{noformat}\nif (x) { noformat} y\n{noformat}');
    expect(wiki).toContain('# applyCoupon');
  });
});
