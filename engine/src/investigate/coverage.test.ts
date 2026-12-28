import { describe, expect, it } from 'vitest';
import { makeRepo } from '../../test/helpers';
import { coverageBatches, estimateTokens, renderWindow } from './windows';

describe('coverageBatches', () => {
  it('sends every line of every file exactly once, within the budget, marking files complete', async () => {
    const long = Array.from({ length: 900 }, (_, i) => `line ${i + 1} of a long file`).join('\n');
    const dir = makeRepo({ 'a.ts': 'const a = 1;\n', 'b.ts': long, 'c.ts': 'x'.repeat(5000) });
    const batches = [];
    for await (const b of coverageBatches(dir, ['a.ts', 'b.ts', 'missing.ts', 'c.ts'], 1200)) batches.push(b);
    const lines = new Map<string, number[]>();
    for (const b of batches) for (const w of b.windows) {
      for (let l = w.startLine; l <= w.endLine; l++) lines.set(w.file, [...(lines.get(w.file) ?? []), l]);
    }
    expect(lines.get('b.ts')).toEqual(Array.from({ length: 900 }, (_, i) => i + 1));
    expect(lines.get('a.ts')).toEqual([1, 2]);
    expect(batches.flatMap((b) => b.completed)).toEqual(['a.ts', 'b.ts', 'c.ts']);
    for (const b of batches) {
      expect(b.windows.reduce((n, w) => n + estimateTokens(renderWindow(w)), 0)).toBe(b.tokens);
      expect(b.tokens).toBeLessThanOrEqual(1200);
    }
  });
});
