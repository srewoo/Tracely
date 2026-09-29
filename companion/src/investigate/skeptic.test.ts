import { describe, expect, it } from 'vitest';
import type { Finding, RepoRecord } from '@tracely/shared';
import { makeRepo } from '../../test/helpers';
import { citedCode, verdictOf } from './skeptic';

describe('citedCode', () => {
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
