import { afterEach, describe, expect, it } from 'vitest';
import { TracelyError } from '@tracely/shared';
import { repoNameFromUrl, validateRemoteUrl } from './url';

describe('validateRemoteUrl', () => {
  afterEach(() => {
    delete process.env.TRACELY_ALLOW_FILE_URLS;
  });

  it('accepts https, ssh and scp-style URLs', () => {
    for (const ok of ['https://github.com/acme/shop.git', 'ssh://git@host/acme/shop.git', 'git@github.com:acme/shop.git']) {
      expect(validateRemoteUrl(` ${ok} `)).toBe(ok);
    }
  });

  it('rejects insecure, credential-bearing, option-like, and file URLs', () => {
    for (const bad of ['http://h/r.git', 'git://h/r.git', 'https://u:p@h/r.git', '-oProxyCommand=x@h:y', 'file:///tmp/r']) {
      expect(() => validateRemoteUrl(bad)).toThrow(TracelyError);
    }
  });

  it('allows file:// only when explicitly enabled', () => {
    process.env.TRACELY_ALLOW_FILE_URLS = '1';
    expect(validateRemoteUrl('file:///tmp/r')).toBe('file:///tmp/r');
  });

  it('derives repository names', () => {
    expect(repoNameFromUrl('https://github.com/acme/shop.git')).toBe('shop');
    expect(repoNameFromUrl('git@github.com:acme/shop-web.git')).toBe('shop-web');
    expect(repoNameFromUrl('https://gitlab.com/acme/api/')).toBe('api');
  });
});
