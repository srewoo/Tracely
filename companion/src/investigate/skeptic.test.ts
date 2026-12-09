import { describe, expect, it } from 'vitest';
import type { Finding, RepoRecord } from '@tracely/shared';
import { makeRepo, useTempHome } from '../../test/helpers';
import { buildMap } from '../analysis/map';
import { connectFolder } from '../repo/connect';
import { citedCode, verdictOf } from './skeptic';

describe('citedCode', () => {
  useTempHome();

  it('adds the definitions of functions the cited lines call, one hop, skipping keywords', async () => {
    const path = makeRepo({
      'app/api/tokens.py': 'def get_token():\n    token = user.issue_token()\n    db_commit()\n    return token\n',
      'app/models.py': 'class User:\n    def issue_token(self):\n        self.token = make()\n        return self.token\n',
      'app/db.py': 'def db_commit():\n    session.commit()\n',
    });
    const repo = { repoId: 'abcdef012345', source: 'folder', name: 'r', path, createdAt: '' } as RepoRecord;
    const finding = { id: 'f1', evidence: [{ file: 'app/api/tokens.py', startLine: 2, endLine: 2, excerpt: '', type: 'model-inferred' }] } as unknown as Finding;
    const windows = await citedCode(repo, finding);
    expect(windows.map((w) => w.file)).toEqual(['app/api/tokens.py', 'app/models.py', 'app/db.py']);
    expect(windows[1]?.lines.join('\n')).toContain('def issue_token');
  });

  it('finds Java and C++ methods, which have no def/function keyword, through the code map', async () => {
    const repo = await connectFolder(makeRepo({
      'src/main/java/app/Checkout.java': 'class Checkout {\n  int pay(Cart c) {\n    return ledger.charge(c.total());\n  }\n}\n',
      'src/main/java/app/Ledger.java': 'class Ledger {\n  int charge(int amount) {\n    if (amount < 0) return 0;\n    return amount;\n  }\n}\n',
      'native/price.cpp': 'int round_price(int cents) {\n  return cents / 100 * 100;\n}\n',
      'native/cart.cpp': 'int Cart::total() const {\n  return round_price(sum);\n}\n',
    }));
    await buildMap(repo);
    const java = await citedCode(repo, { id: 'f1', evidence: [{ file: 'src/main/java/app/Checkout.java', startLine: 3, endLine: 3, excerpt: '', type: 'model-inferred' }] } as unknown as Finding);
    expect(java.map((w) => w.file)).toEqual(['src/main/java/app/Checkout.java', 'src/main/java/app/Ledger.java']);
    expect(java[1]?.lines.join('\n')).toContain('int charge(int amount)');
    const cpp = await citedCode(repo, { id: 'f2', evidence: [{ file: 'native/cart.cpp', startLine: 2, endLine: 2, excerpt: '', type: 'model-inferred' }] } as unknown as Finding);
    expect(cpp.map((w) => w.file)).toEqual(['native/cart.cpp', 'native/price.cpp']);
  });

  it('confirms only a visible, unexplained defect', () => {
    expect(verdictOf({ isDefect: true, intendedOrDocumented: false, needsUnseenCode: false })).toBe('confirmed');
    expect(verdictOf({ isDefect: true, intendedOrDocumented: true, needsUnseenCode: false })).toBe('rejected');
    expect(verdictOf({ isDefect: true, intendedOrDocumented: false, needsUnseenCode: true })).toBe('unsure');
    expect(verdictOf({ isDefect: false, intendedOrDocumented: false, needsUnseenCode: false })).toBe('rejected');
  });

  it('widens a citation to its whole enclosing function', async () => {
    const body = ['def intcomma(value):', '    """Docstring', ...Array.from({ length: 40 }, (_, i) => `    line ${i}`), '    """', '    return float(value)', ''];
    const path = makeRepo({ 'num.py': body.join('\n') });
    const repo = { repoId: 'abcdef012345', source: 'folder', name: 'r', path, createdAt: '' } as RepoRecord;
    const finding = { id: 'f1', evidence: [{ file: 'num.py', startLine: 3, endLine: 3, excerpt: '', type: 'model-inferred' }] } as unknown as Finding;
    const [w] = await citedCode(repo, finding);
    expect(w?.lines.join('\n')).toContain('return float(value)');
  });
});
