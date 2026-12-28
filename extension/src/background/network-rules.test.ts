// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { networkRules } from './network-rules';

describe('networkRules', () => {
  it("only touches the extension's own requests", () => {
    for (const rule of networkRules('abc')) expect(rule.condition.initiatorDomains).toEqual(['abc']);
  });

  it('calls itself Git only on the two Git addresses', () => {
    const git = networkRules('abc').find((r) => r.condition.regexFilter);
    const filter = new RegExp(git?.condition.regexFilter ?? '');
    expect(filter.test('https://github.com/a/b.git/info/refs?service=git-upload-pack')).toBe(true);
    expect(filter.test('https://github.com/a/b.git/git-upload-pack')).toBe(true);
    expect(filter.test('https://api.github.com/user')).toBe(false);
  });
});
