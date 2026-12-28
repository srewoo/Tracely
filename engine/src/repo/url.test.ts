import { afterEach, describe, expect, it } from 'vitest';
import { TracelyError } from '@tracely/shared';
import { config } from '../platform/config';
import { connectClone } from './connect';
import { repoNameFromUrl, validateRemoteUrl } from './url';

describe('validateRemoteUrl', () => {
  afterEach(() => { config.allowLocalGit = false; });

  it('accepts https URLs, and turns SSH ones into the https address of the same repository', () => {
    expect(validateRemoteUrl(' https://github.com/acme/shop.git ')).toBe('https://github.com/acme/shop.git');
    expect(validateRemoteUrl('ssh://git@host/acme/shop.git')).toBe('https://host/acme/shop.git');
    expect(validateRemoteUrl('git@github.com:acme/shop.git')).toBe('https://github.com/acme/shop.git');
  });

  it('rejects insecure, credential-bearing, option-like, and file URLs', () => {
    for (const bad of ['http://h/r.git', 'git://h/r.git', 'https://u:p@h/r.git', '-oProxyCommand=x@h:y', 'file:///tmp/r', 'http://127.0.0.1:1/r.git']) {
      expect(() => validateRemoteUrl(bad), bad).toThrow(TracelyError);
    }
  });

  it('rejects URLs that could show one host and reach another', async () => {
    for (const url of ['https://evil.example#@github.com/o/r', 'https://evil.example?@github.com/o/r']) {
      expect(() => validateRemoteUrl(url)).toThrow(TracelyError);
      await expect(connectClone({ url, token: 'tok_SECRET' })).rejects.toMatchObject({ code: 'BAD_URL' });
    }
  });

  it('allows a local server only when explicitly enabled', () => {
    config.allowLocalGit = true;
    expect(validateRemoteUrl('http://127.0.0.1:81/r.git')).toBe('http://127.0.0.1:81/r.git');
    expect(() => validateRemoteUrl('http://example.com/r.git')).toThrow(TracelyError);
  });

  it('derives repository names', () => {
    expect(repoNameFromUrl('https://github.com/acme/shop.git')).toBe('shop');
    expect(repoNameFromUrl('git@github.com:acme/shop-web.git')).toBe('shop-web');
    expect(repoNameFromUrl('https://gitlab.com/acme/api/')).toBe('api');
  });
});
