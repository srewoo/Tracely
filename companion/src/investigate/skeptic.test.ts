import { describe, expect, it } from 'vitest';
import type { Finding, RepoRecord } from '@tracely/shared';
import { makeRepo, useTempHome } from '../../test/helpers';
import { buildMap } from '../analysis/map';
import { connectFolder } from '../repo/connect';
import { citedCode, confirmedFinding, findingIdOf, verdictOf } from './skeptic';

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
    // Shown to be unreachable from its callers: rejected; callers not shown: unsure, never confirmed.
    expect(verdictOf({ isDefect: true, intendedOrDocumented: false, reachable: 'no', needsUnseenCode: false })).toBe('rejected');
    expect(verdictOf({ isDefect: true, intendedOrDocumented: false, reachable: 'unknown', needsUnseenCode: false })).toBe('unsure');
    expect(verdictOf({ isDefect: true, intendedOrDocumented: false, reachable: 'yes', needsUnseenCode: false })).toBe('confirmed');
  });

  it('confirms only with a worked example, unless the provider sent no example field at all', () => {
    const agreed = { isDefect: true, intendedOrDocumented: false, reachable: 'yes', needsUnseenCode: false } as const;
    expect(verdictOf({ ...agreed, example: 'maxAge 1.5 gives "Max-Age=1.5"; it should be an integer' })).toBe('confirmed');
    expect(verdictOf({ ...agreed, example: '  ' })).toBe('unsure');
    expect(verdictOf(agreed)).toBe('confirmed');
    // Rejected because a definition was not shown: held back as unsure, not thrown out.
    expect(verdictOf({ ...agreed, isDefect: false, needsUnseenCode: true, example: '' })).toBe('unsure');
    // A missing example never rescues a report the review rejected.
    expect(verdictOf({ ...agreed, isDefect: false, example: '' })).toBe('rejected');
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

describe('confirmedFinding', () => {
  const finding = {
    id: 'f1', title: 't', summary: 's', trigger: 'tr', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
    verify: 'v', flow: { name: 'x', inferred: true, steps: [] }, evidence: [{ file: 'a.ts', startLine: 1, endLine: 1, excerpt: 'x', type: 'model-inferred' }],
  } as const satisfies Finding;

  it('is high when the second review agrees and saw how a real input reaches the failure', () => {
    expect(confirmedFinding(finding, 'yes')).toMatchObject({ confidence: 'high', doubleChecked: true });
    expect(confirmedFinding(finding, 'yes').confidenceRationale).toMatch(/reachable/i);
  });

  it('stays medium when the second review agreed but did not say the input can arrive', () => {
    expect(confirmedFinding(finding, undefined)).toMatchObject({ confidence: 'medium', doubleChecked: true });
  });
});

describe('findingIdOf', () => {
  it('maps an echoed report header or a case change back to the finding, and nothing else', () => {
    const ids = new Set(['m3-f2', 'm1-f1']);
    expect(findingIdOf('m3-f2', ids)).toBe('m3-f2');
    expect(findingIdOf('Report m3-f2:', ids)).toBe('m3-f2');
    expect(findingIdOf(' M1-F1 ', ids)).toBe('m1-f1');
    expect(findingIdOf('f2', ids)).toBeUndefined();
  });
});
