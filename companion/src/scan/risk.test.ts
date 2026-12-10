import { describe, expect, it } from 'vitest';
import { commitFiles, makeRepo } from '../../test/helpers';
import { branchCount, parseHistory, riskRanking, riskScore } from './risk';

describe('risk ranking', () => {
  it('counts commits and fix commits per file from one log', () => {
    const log = '\0Fix rounding bug\nsrc/a.ts\nsrc/b.ts\n\0Add feature\nsrc/a.ts\n\0hotfix: crash\nsrc/a.ts\n';
    expect(Object.fromEntries(parseHistory(log))).toEqual({ 'src/a.ts': { churn: 3, fixes: 2 }, 'src/b.ts': { churn: 1, fixes: 1 } });
  });

  it('counts branching, and weighs past fixes above plain churn', () => {
    expect(branchCount('if (a && b) { for (;;) {} } else if (c) {} x ?? y')).toBe(5);
    expect(riskScore({ churn: 0, fixes: 3, complexity: 0, fanIn: 0 })).toBeGreaterThan(riskScore({ churn: 3, fixes: 0, complexity: 0, fanIn: 0 }));
  });

  it('ranks a file with a history of fixes above a quiet one, and says when history was used', async () => {
    const repo = makeRepo({ 'src/pricing.ts': 'export const price = 1;\n', 'src/quiet.ts': 'export const q = 1;\n' });
    for (let i = 0; i < 6; i++) commitFiles(repo, { 'src/pricing.ts': `export const price = ${i + 2};\n` }, i % 2 ? `fix: price bug ${i}` : `tweak ${i}`);
    const ranking = await riskRanking(repo, ['src/pricing.ts', 'src/quiet.ts']);
    expect(ranking.history).toBe(true);
    expect(ranking.scores.get('src/pricing.ts') ?? 0).toBeGreaterThan(ranking.scores.get('src/quiet.ts') ?? 0);
  });

  it('measures history up to the analyzed commit, so an old pinned commit still has one', async () => {
    const repo = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
    const old = { GIT_AUTHOR_DATE: '2019-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2019-01-01T00:00:00Z' };
    for (let i = 0; i < 6; i++) commitFiles(repo, { 'src/a.ts': `export const a = ${i};\n` }, `fix: a ${i}`, old);
    expect((await riskRanking(repo, ['src/a.ts'])).history).toBe(true);
  });

  it('falls back to code signals without history, and counts files that use a module', async () => {
    const repo = makeRepo({
      'src/branchy.ts': 'export function f(a, b) { if (a) { return 1 } if (b && a) { return 2 } return a ?? b }\n',
      'src/plain.ts': 'export const p = 1;\n',
      'src/use1.ts': "import { f } from './branchy';\n",
      'src/use2.ts': "import { f } from './branchy';\n",
    });
    const ranking = await riskRanking(repo, ['src/branchy.ts', 'src/plain.ts']);
    expect(ranking.history).toBe(false);
    expect(ranking.scores.get('src/branchy.ts') ?? 0).toBeGreaterThan(ranking.scores.get('src/plain.ts') ?? 0);
  });
});
