import { describe, expect, it } from 'vitest';
import { redact } from './log';

describe('redact', () => {
  it('removes token-shaped values and known secrets', () => {
    const text = 'token ghp_abcdefghijklmnopqrstuvwxyz0123 glpat-abcdefghijklmnopqrstu Bearer abc.def https://u:pw@host/x mysecret';
    const out = redact(text, ['mysecret']);
    for (const bad of ['ghp_', 'glpat-', 'abc.def', 'u:pw@', 'mysecret']) expect(out).not.toContain(bad);
  });
});
