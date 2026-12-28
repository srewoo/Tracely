import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeRepo } from '../../test/helpers';
import { buildWindows, mergeRanges } from './windows';

const numbered = (n: number): string => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

describe('windows', () => {
  it('merges overlapping padded ranges and clamps to the file', () => {
    expect(mergeRanges([10, 12, 100], 5, 200)).toEqual([[5, 17], [95, 105]]);
    expect(mergeRanges([2], 40, 10)).toEqual([[1, 10]]);
  });

  it('fills windows in rank order until the budget is spent', async () => {
    const dir = makeRepo({ 'a.ts': numbered(200), 'b.ts': numbered(200) });
    const ranked = [{ file: 'a.ts', score: 2, lines: [100] }, { file: 'b.ts', score: 1, lines: [100] }];
    const windows = await buildWindows(dir, ranked, 400);
    expect(windows.map((w) => w.file)).toEqual(['a.ts']);
    expect(windows[0]).toMatchObject({ startLine: 60, endLine: 140 });
    expect(windows[0]?.lines[0]).toBe('line 60');
  });

  it('truncates a single oversized window rather than returning nothing', async () => {
    const dir = makeRepo({ 'a.ts': numbered(200) });
    const windows = await buildWindows(dir, [{ file: 'a.ts', score: 1, lines: [100] }], 30);
    expect(windows).toHaveLength(1);
    expect(windows[0]?.endLine).toBeLessThan(140);
  });

  it('skips symlinks so files outside the repository are never read', async () => {
    const dir = makeRepo({ 'a.ts': 'x\n' });
    symlinkSync('/etc/hosts', join(dir, 'link.ts'));
    expect(await buildWindows(dir, [{ file: 'link.ts', score: 1, lines: [1] }], 1000)).toEqual([]);
  });
});
