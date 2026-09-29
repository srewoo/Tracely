import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commitFiles, makeRepo } from '../../test/helpers';
import { recencyScores } from './recency';

describe('recencyScores', () => {
  it('ranks uncommitted edits first, then files from newer commits above older ones', async () => {
    const dir = makeRepo({ 'old.ts': '1', 'mid.ts': '1', 'untouched.ts': '1' });
    commitFiles(dir, { 'mid.ts': '2' });
    commitFiles(dir, { 'new.ts': '1' });
    writeFileSync(`${dir}/old.ts`, 'edited');
    const s = await recencyScores(dir);
    expect(s.get('old.ts')).toBe(6);
    expect(s.get('new.ts') ?? 0).toBeGreaterThan(s.get('mid.ts') ?? 0);
    expect(s.get('mid.ts') ?? 0).toBeGreaterThan(s.get('untouched.ts') ?? 0);
  });
});
