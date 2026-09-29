import { describe, expect, it } from 'vitest';
import { classifyPage } from './page-context';

describe('classifyPage', () => {
  it('recognizes GitHub, Jira, and Sentry issue pages', () => {
    expect(classifyPage('https://github.com/acme/shop/issues/42')).toMatchObject({ kind: 'issue', site: 'GitHub', label: 'acme/shop#42' });
    expect(classifyPage('https://acme.atlassian.net/browse/SHOP-123')).toMatchObject({ site: 'Jira', label: 'SHOP-123' });
    expect(classifyPage('https://acme.atlassian.net/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-7')).toMatchObject({ label: 'SHOP-7' });
    expect(classifyPage('https://acme.sentry.io/issues/4455667/?project=1')).toMatchObject({ site: 'Sentry' });
    expect(classifyPage('https://sentry.io/organizations/acme/issues/99/')).toMatchObject({ site: 'Sentry' });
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
