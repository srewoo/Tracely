import { describe, expect, it } from 'vitest';
import { classifyPage, originsFor } from './page-context';

describe('classifyPage', () => {
  it('recognizes GitHub, Jira, and Sentry issue pages', () => {
    expect(classifyPage('https://github.com/acme/shop/issues/42')).toMatchObject({ kind: 'issue', site: 'GitHub', label: 'acme/shop#42' });
    expect(classifyPage('https://acme.atlassian.net/browse/SHOP-123')).toMatchObject({ site: 'Jira', label: 'SHOP-123' });
    expect(classifyPage('https://acme.atlassian.net/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-7')).toMatchObject({ label: 'SHOP-7' });
    expect(classifyPage('https://acme.sentry.io/issues/4455667/?project=1')).toMatchObject({ site: 'Sentry' });
    expect(classifyPage('https://sentry.io/organizations/acme/issues/99/')).toMatchObject({ site: 'Sentry' });
  });

  it('recognizes GitLab issues, and self-managed GitLab, Jira Data Center, and Sentry hosts from settings', () => {
    expect(classifyPage('https://gitlab.com/acme/web/shop/-/issues/12')).toMatchObject({ site: 'GitLab', label: 'acme/web/shop#12' });
    const hosts = { gitlab: 'git.acme.dev', jira: 'jira.acme.dev:8443', sentry: 'sentry.acme.dev' };
    expect(classifyPage('https://git.acme.dev/team/api/-/work_items/7', hosts)).toMatchObject({ site: 'GitLab', label: 'team/api#7' });
    expect(classifyPage('https://jira.acme.dev:8443/browse/OPS-9', hosts)).toMatchObject({ site: 'Jira', label: 'OPS-9' });
    expect(classifyPage('https://sentry.acme.dev/organizations/acme/issues/55/', hosts)).toMatchObject({ site: 'Sentry' });
    // Without the setting, an unknown host is never read.
    expect(classifyPage('https://jira.acme.dev/browse/OPS-9')).toBeNull();
  });

  it('asks only for the public hosts plus the user’s own instances, without ports', () => {
    expect(originsFor('issues', { jira: 'jira.acme.dev:8443' })).toContain('https://jira.acme.dev/*');
    expect(originsFor('repos', { gitlab: 'git.acme.dev' })).toEqual(['https://github.com/*', 'https://gitlab.com/*', 'https://bitbucket.org/*', 'https://git.acme.dev/*']);
    expect(originsFor('localhost', { gitlab: 'git.acme.dev' })).toEqual(['http://localhost/*', 'http://127.0.0.1/*']);
  });

  it('recognizes local apps and hides query strings from the route', () => {
    expect(classifyPage('http://localhost:3000/cart/checkout?token=abc')).toEqual({
      kind: 'localhost', url: 'http://localhost:3000/cart/checkout?token=abc', route: '/cart/checkout?…',
    });
    expect(classifyPage('http://127.0.0.1:5173/')).toMatchObject({ kind: 'localhost', route: '/' });
  });

  it('ignores everything else', () => {
    for (const url of ['https://github.com/acme/shop', 'https://github.com/acme/shop/pull/3', 'https://example.com/issues/1', 'https://localhost/x', 'nope']) {
      expect(classifyPage(url)).toBeNull();
    }
  });
});
