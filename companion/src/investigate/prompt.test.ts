import { describe, expect, it } from 'vitest';
import { buildUserPrompt } from './prompt';

describe('buildUserPrompt', () => {
  it('includes the symptom, optional context, and numbered excerpts', () => {
    const prompt = buildUserPrompt('Total is wrong', { route: '/cart' }, [
      { file: 'src/a.ts', startLine: 7, endLine: 8, lines: ['const a = 1;', 'return a;'] },
    ]);
    expect(prompt).toContain('Symptom:\nTotal is wrong');
    expect(prompt).toContain('Route or URL:\n/cart');
    expect(prompt).not.toContain('Error text');
    expect(prompt).toContain('--- src/a.ts (lines 7-8)\n7| const a = 1;\n8| return a;');
  });
});
