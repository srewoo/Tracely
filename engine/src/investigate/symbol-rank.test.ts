import { describe, expect, it } from 'vitest';
import { queryTerms, rankBySymbols, scaleSymbolHits, splitIdentifier, termsMatch, type SymbolFile } from './symbol-rank';

const index: SymbolFile = {
  key: 'k',
  defs: {
    'app/auth/session_controller.py': [['authenticate_user', 12], ['create_session', 40]],
    'app/billing/charges.ts': [['chargeCard', 5], ['refundCharge', 30]],
    'app/cart/basket.ts': [['addItem', 3], ['removeItem', 20]],
    'app/utils/strings.ts': [['slugify', 1], ['truncate', 9]],
  },
};

describe('symbol ranking', () => {
  it('splits camelCase, snake_case and acronyms into stemmed words', () => {
    expect(splitIdentifier('placeOrderService')).toEqual(['plac', 'ord', 'servic']);
    expect(splitIdentifier('create_sessions')).toEqual(['creat', 'session']);
    expect(splitIdentifier('HTTPServer')).toEqual(['http', 'serv']);
  });

  it('matches word forms that stem differently', () => {
    expect(termsMatch('authent', 'authenticat')).toBe(true);
    expect(termsMatch('log', 'login')).toBe(false);
  });

  it('adds the code spellings of bug-report words at a lower weight', () => {
    const terms = queryTerms("I can't login after resetting my password");
    expect(terms.get('login')).toBe(1);
    expect(terms.get('session')).toBe(0.5);
  });

  it('finds the file behind a plain-words symptom that never names the code', () => {
    const hits = rankBySymbols(index, 'Users cannot login, the page just reloads');
    expect(hits[0]?.file).toBe('app/auth/session_controller.py');
    expect(hits[0]?.lines).toContain(12);
  });

  it('prefers files matching the report’s words over unrelated ones', () => {
    const hits = rankBySymbols(index, 'payment gets charged twice');
    expect(hits[0]?.file).toBe('app/billing/charges.ts');
    expect(hits.map((h) => h.file)).not.toContain('app/utils/strings.ts');
  });

  it('returns nothing when no word matches', () => {
    expect(rankBySymbols(index, 'zebra quokka')).toEqual([]);
  });

  it('rescales symbol scores below the best grep score', () => {
    const scaled = scaleSymbolHits([{ file: 'a', score: 4, lines: [1] }, { file: 'b', score: 2, lines: [1] }], 10);
    expect(scaled[0]?.score).toBeCloseTo(6);
    expect(scaled[1]?.score).toBeCloseTo(3);
  });
});
