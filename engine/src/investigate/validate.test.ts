import { describe, expect, it } from 'vitest';
import { COUPON_FIXTURE } from '../../test/helpers';
import { normalizeFindings } from './validate';

const lines = COUPON_FIXTURE.files['src/cart/pricing.ts'].split('\n');
const windows = [{ file: 'src/cart/pricing.ts', startLine: 1, endLine: lines.length, lines }];

describe('normalizeFindings', () => {
  it('caps confidence, labels evidence, normalizes paths, and uses real excerpts', () => {
    const [finding] = normalizeFindings(COUPON_FIXTURE.reply, windows);
    expect(finding).toMatchObject({
      confidence: 'medium',
      flow: { inferred: true, steps: [{ file: 'src/cart/pricing.ts', line: 3 }] },
      evidence: [{ file: 'src/cart/pricing.ts', startLine: 1, endLine: 3, type: 'model-inferred' }],
    });
    expect(finding?.evidence[0]?.excerpt).toBe(lines.slice(0, 3).join('\n'));
  });

  it('drops evidence outside the provided windows and findings left without evidence', () => {
    const invented = {
      findings: [{ ...COUPON_FIXTURE.reply.findings[0], evidence: [{ file: 'src/secret.ts', startLine: 1, endLine: 2 }] }],
    };
    expect(normalizeFindings(invented, windows)).toEqual([]);
  });

  it('rejects output that does not match the schema', () => {
    expect(() => normalizeFindings({ findings: [{ title: 'x' }] }, windows)).toThrow(/understood/);
  });
});

describe('runtime evidence', () => {
  const withRuntime = (quote: string) => ({
    findings: [{ ...COUPON_FIXTURE.reply.findings[0], confidence: 'high', runtimeEvidence: quote, fixDirection: '' }],
  });
  const runtime = "console.error: TypeError: Cannot read properties of undefined (reading 'amount') at applyCoupon";

  it('keeps high confidence only when the quoted line was really captured', () => {
    const [kept] = normalizeFindings(withRuntime("TypeError: Cannot read properties of undefined (reading 'amount')"), windows, runtime);
    expect(kept).toMatchObject({ confidence: 'high', runtimeEvidence: "TypeError: Cannot read properties of undefined (reading 'amount')" });
    const [capped] = normalizeFindings(withRuntime('TypeError: something the model invented'), windows, runtime);
    expect(capped?.confidence).toBe('medium');
    expect(capped).not.toHaveProperty('runtimeEvidence');
  });

  it('drops an empty fix direction', () => {
    const [f] = normalizeFindings(withRuntime(''), windows, runtime);
    expect(f).not.toHaveProperty('fixDirection');
  });
});
