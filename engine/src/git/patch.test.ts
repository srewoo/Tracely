import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../test/helpers';
import { applyPatch, parsePatch, unifiedPatch } from './patch';

/** A repeatable stream of numbers in [0, 1). */
function random(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}

function edited(next: () => number, text: string): string {
  const out = text.split('\n').flatMap((line) => {
    const roll = next();
    if (roll < 0.05) return [];
    if (roll < 0.1) return [line, `added ${Math.floor(next() * 5)}`];
    return roll < 0.15 ? [`${line} edited`] : [line];
  });
  return out.join('\n') + (next() < 0.2 ? '' : '\n');
}

function gitApply(before: string, patch: string): string {
  const dir = tempDir();
  writeFileSync(join(dir, 'f.txt'), before);
  writeFileSync(join(dir, 'p.diff'), patch);
  execFileSync('git', ['apply', '--whitespace=nowarn', 'p.diff'], { cwd: dir, stdio: 'pipe' });
  return readFileSync(join(dir, 'f.txt'), 'utf8');
}

describe('patches', () => {
  it('makes patches that git applies, and applies them itself with the same result', () => {
    const next = random(7);
    for (let round = 0; round < 40; round++) {
      const before = Array.from({ length: 5 + Math.floor(next() * 60) }, () => `row ${Math.floor(next() * 12)}`).join('\n') + (next() < 0.2 ? '' : '\n');
      const after = edited(next, before);
      if (after === before) continue;
      const patch = unifiedPatch('f.txt', before, after);
      expect(gitApply(before, patch)).toBe(after);
      const [parsed, ...more] = parsePatch(patch);
      expect(more).toEqual([]);
      expect(parsed && applyPatch(before, parsed)).toBe(after);
    }
  });

  it('refuses to apply to text that differs where the patch touches it', () => {
    const [patch] = parsePatch(unifiedPatch('f.txt', 'a\nb\nc\n', 'a\nB\nc\n'));
    expect(patch && applyPatch('a\nx\nc\n', patch)).toBeNull();
  });

  it.each([
    ['a new file', 'diff --git a/n b/n\nnew file mode 100755\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+x\n'],
    ['a deletion', 'diff --git a/n b/n\ndeleted file mode 100644\n--- a/n\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n'],
    ['a rename', 'diff --git a/n b/m\nsimilarity index 100%\nrename from n\nrename to m\n'],
    ['a mode change', 'diff --git a/n b/n\nold mode 100644\nnew mode 100755\n'],
  ])('refuses %s', (_name, patch) => {
    expect(() => parsePatch(patch)).toThrow();
  });
});
