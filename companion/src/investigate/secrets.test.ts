import { describe, expect, it } from 'vitest';
import { redactSecretLines, redactSecretText } from './secrets';

describe('secret redaction', () => {
  it('redacts well-known token formats', () => {
    const text = [
      'aws = "AKIAIOSFODNN7EXAMPLE"',
      'gh = ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'gl = glpat-abcdefghijklmnopqrst',
      'slack = xoxb-1234567890-abcdefghij',
      'stripe = sk_live_abcdefghijklmnopqrstuvwx',
      'google = AIzaSyA-abcdefghijklmnopqrstuvwxyz0123456',
      'jwt = eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123_-xyz',
    ].join('\n');
    const { text: out, count } = redactSecretText(text);
    for (const leak of ['AKIAIOSFODNN7', 'ghp_', 'glpat-', 'xoxb-', 'sk_live_', 'AIzaSy', 'eyJhbGci']) expect(out).not.toContain(leak);
    expect(count).toBe(7);
  });

  it('redacts quoted values assigned to secret-looking names but keeps the code shape', () => {
    const { text: out } = redactSecretText(`const password = "hunter2hunter2";\nDB_TOKEN: 'abcd1234efgh'\nconst title = "hello world";`);
    expect(out).toContain('const password = "[REDACTED]";');
    expect(out).toContain("DB_TOKEN: '[REDACTED]'");
    expect(out).toContain('const title = "hello world";');
  });

  it('blanks private key blocks line by line so line numbers stay aligned', () => {
    const lines = ['a', '-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA', 'abc', '-----END RSA PRIVATE KEY-----', 'b'];
    const { lines: out, count } = redactSecretLines(lines);
    expect(out).toHaveLength(lines.length);
    expect(out.slice(1, 5).every((l) => l === '[REDACTED PRIVATE KEY]')).toBe(true);
    expect(out[0]).toBe('a');
    expect(count).toBe(1);
  });
});
