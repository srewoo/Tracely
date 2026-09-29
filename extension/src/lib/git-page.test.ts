import { describe, expect, it } from 'vitest';
import { normalizeRemote, parseGitPage } from './git-page';

describe('parseGitPage', () => {
  it('reads GitHub repositories, with a branch from /tree/', () => {
    expect(parseGitPage('https://github.com/acme/shop-web')).toEqual({
      host: 'github.com', provider: 'GitHub', slug: 'acme/shop-web', cloneUrl: 'https://github.com/acme/shop-web.git',
    });
    expect(parseGitPage('https://github.com/acme/shop-web/tree/release-2/src')).toMatchObject({ ref: 'release-2' });
    expect(parseGitPage('https://github.com/acme/shop-web/pull/12')).toMatchObject({ slug: 'acme/shop-web' });
  });

  it('ignores GitHub pages that are not repositories', () => {
    for (const url of ['https://github.com/', 'https://github.com/settings/tokens', 'https://github.com/orgs/acme/repos', 'https://github.com/acme']) {
      expect(parseGitPage(url)).toBeNull();
    }
  });

  it('reads nested GitLab groups and Bitbucket repositories', () => {
    expect(parseGitPage('https://gitlab.com/acme/platform/api/-/tree/main')).toMatchObject({
      slug: 'acme/platform/api', ref: 'main', cloneUrl: 'https://gitlab.com/acme/platform/api.git',
    });
    expect(parseGitPage('https://bitbucket.org/acme/shop/src/develop/')).toMatchObject({ slug: 'acme/shop', ref: 'develop', provider: 'Bitbucket' });
  });

  it('ignores other hosts and malformed URLs', () => {
    expect(parseGitPage('https://example.com/acme/shop')).toBeNull();
    expect(parseGitPage('not a url')).toBeNull();
  });

  it('normalizes remotes for matching', () => {
    expect(normalizeRemote('https://GitHub.com/Acme/Shop-Web.git/')).toBe('github.com/acme/shop-web');
    expect(normalizeRemote('git@github.com:acme/shop-web.git')).toBe('github.com/acme/shop-web');
  });
});
