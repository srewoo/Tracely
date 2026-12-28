import { describe, expect, it } from 'vitest';
import { extractKeywords } from './keywords';

describe('extractKeywords', () => {
  it('weights quoted strings, routes, codes, and identifiers above plain words', () => {
    const kws = extractKeywords("Coupon 'SAVE10' still applied after applyCoupon() on /cart/checkout returns 409, doesn't work");
    const weight = (t: string): number | undefined => kws.find((k) => k.term === t)?.weight;
    expect(weight('SAVE10')).toBe(3);
    expect(weight('/cart/checkout')).toBe(3);
    expect(weight('409')).toBe(3);
    expect(weight('applyCoupon')).toBe(2);
    expect(weight('Coupon')).toBe(1);
  });

  it('drops stopwords and does not treat apostrophes as quotes', () => {
    const terms = extractKeywords("it doesn't apply and can't pay after the update").map((k) => k.term);
    expect(terms).not.toContain('after');
    expect(terms.some((t) => t.includes(' '))).toBe(false);
    expect(extractKeywords('the and for with')).toEqual([]);
  });

  it('caps the number of terms and orders by weight then length', () => {
    const kws = extractKeywords('alpha bravo charlie delta echoes foxtrot golfing hotel indigo juliet kilos limas mikes', 5);
    expect(kws).toHaveLength(5);
    expect(kws[0]?.term.length).toBeGreaterThanOrEqual(kws[4]?.term.length ?? 0);
  });

  it('ignores JSON fragments and abbreviations, and keeps short type names', () => {
    const terms = extractKeywords('Deserializing into a Map with a duplicate key does not throw, e.g. {"a":null,"a":1}').map((k) => k.term);
    expect(terms).toContain('Map');
    expect(terms).toContain('duplicate');
    expect(terms.some((t) => t.includes(':null') || t === 'e.g')).toBe(false);
  });
});

