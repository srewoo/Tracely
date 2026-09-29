import { describe, expect, it } from 'vitest';
import { makeRepo } from '../../test/helpers';
import { grepFiles, parseGrep, rankHits } from './rank';

describe('ranking', () => {
  it('parses git grep output into lines per file', () => {
    expect(parseGrep('src/a.ts:3:foo\nsrc/a.ts:9:foo\nb.ts:1:foo\n')).toEqual(
      new Map([['src/a.ts', [3, 9]], ['b.ts', [1]]]),
    );
  });

  it('ranks files by weighted hits and skips vendored directories', async () => {
    const dir = makeRepo({
      'src/cart.ts': 'applyCoupon\napplyCoupon\ncoupon\n',
      'src/other.ts': 'coupon\n',
      'node_modules/dep/index.js': 'applyCoupon\n',
    });
    const hits = await grepFiles(dir, [{ term: 'applyCoupon', weight: 2 }, { term: 'coupon', weight: 1 }]);
    expect(hits.map((h) => h.file)).toEqual(['src/cart.ts', 'src/other.ts']);
    expect(hits[0]?.lines).toEqual([1, 2, 3]);
  });

  it('ranks source above docs and tests, and boosts files named after a term', () => {
    const acc = (score: number) => ({ score, terms: 1, lines: new Set([1]) });
    const ranked = rankHits(new Map([['README.md', acc(100)], ['src/FooTest.java', acc(40)], ['src/Other.java', acc(35)], ['src/MapAdapter.java', acc(30)]]), ['Map']);
    expect(ranked.map((h) => h.file)).toEqual(['src/MapAdapter.java', 'src/Other.java', 'src/FooTest.java', 'README.md']);
  });
});

