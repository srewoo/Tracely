import { describe, expect, it } from 'vitest';
import { looksLikeSecret, secretIssues } from './secret-rule';

const lines = (path: string, text: string): number[] => secretIssues({ path, lang: 'go', text }).map((i) => i.line);

describe('hard-coded secret rule', () => {
  it('flags real token formats and credential-named variables holding secret-looking values', () => {
    expect(lines('config.ts', 'export const apiKey = "sk_live_abcdefghijklmnopqrstuvwx";')).toEqual([1]);
    expect(lines('db.go', 'const dbPassword = "Pr0d-s3cret-2024!x"')).toEqual([1]);
    expect(lines('aws.py', 'key = "AKIAIOSFODNN7EXAMPLE"')).toEqual([1]);
  });

  it('ignores constant names, header names, placeholders, URLs, comments, and fixtures (all seen on real services)', () => {
    const text = [
      'AUTHORIZER = "authorizer"', 'AUTH_ID = "auth_id"', 'tagServiceAuthHeader = "x-auth-token"', 'EnvLokiPassword = "LOKI_PASSWORD"',
      'ApiKey: "dummyApiKey",', 'token = "[redacted]"', '"token_type": "Bearer",', 'AuthorName: "author_name",',
      'password = "${DB_PASSWORD}"', 'secret: "<your-secret-here>"', '"auth_uri": "https://accounts.google.com/o/oauth2/auth",',
      '// password = "Pr0d-s3cret-2024!x"',
    ].join('\n');
    expect(lines('src/constants.go', text)).toEqual([]);
    expect(lines('src/testsupport/mockdata/data.go', 'const dbPassword = "Pr0d-s3cret-2024!x"')).toEqual([]);
  });

  it('needs length, mixed letters and digits, and no spaces', () => {
    expect(looksLikeSecret('hunter2')).toBe(false);
    expect(looksLikeSecret('authId cannot be empty')).toBe(false);
    expect(looksLikeSecret('a8Kd93LmQ02xZ')).toBe(true);
  });
});
