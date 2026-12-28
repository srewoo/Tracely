import { describe, expect, it } from 'vitest';
import { applyEdits, refuseRedacted, validateOutput, type SentWindow } from './edits';

const window = (file: string, startLine: number, original: string[], lines = original): SentWindow =>
  ({ safe: { file, startLine, endLine: startLine + lines.length - 1, lines }, original });
const SENT = [window('src/a.ts', 3, ['c', 'd', 'e', 'f'])];
const edit = (startLine: number, endLine: number, replacement = 'x', file = 'src/a.ts') => ({ file, startLine, endLine, replacement });
const output = (...edits: unknown[]) => ({ edits, explanation: 'why' });

describe('validateOutput', () => {
  it('accepts edits inside a sent window', () => {
    expect(validateOutput(output(edit(3, 4), edit(5, 6)), SENT).edits).toHaveLength(2);
  });

  it.each([
    ['an unknown file', output(edit(3, 3, 'x', 'src/b.ts'))],
    ['a path escape', output(edit(3, 3, 'x', '../src/a.ts'))],
    ['a range before the window', output(edit(2, 3))],
    ['a range after the window', output(edit(6, 7))],
    ['a reversed range', output(edit(5, 4))],
    ['overlapping edits', output(edit(3, 5), edit(5, 6))],
    ['too many edits', output(...Array.from({ length: 7 }, () => edit(3, 3)))],
    ['an oversized replacement', output(edit(3, 3, 'x'.repeat(9000)))],
    ['too many replacement lines', output(edit(3, 3, 'x\n'.repeat(300)))],
    ['copied line numbers', output(edit(3, 3, '3| c'))],
    ['no edits', output()],
    ['an unknown key', { ...output(edit(3, 3)), diff: '---' }],
  ])('rejects %s', (_name, raw) => {
    expect(() => validateOutput(raw, SENT)).toThrow(expect.objectContaining({ code: 'MODEL_OUTPUT_INVALID' }));
  });
});

describe('invisible characters', () => {
  it.each(['\u202E', '\u2066', '\u200B', '\u200D', '\u2060', '\uFEFF', '\u0007', '\u009B', '\r', '\u2028'])('rejects a replacement that adds %j', (ch) => {
    expect(() => validateOutput(output(edit(3, 3, `if (a${ch}b) {}`)), SENT)).toThrow(/invisible/);
  });

  it('keeps ones the replaced lines already had, but no more of them', () => {
    const sent = [window('src/a.ts', 1, ['x = "a\u200Db";\r'])];
    expect(() => validateOutput(output(edit(1, 1, 'y = "a\u200Db";\r\n')), sent)).not.toThrow();
    expect(() => validateOutput(output(edit(1, 1, 'y = "a\u200D\u200Db";')), sent)).toThrow(/invisible/);
  });
});

describe('refuseRedacted', () => {
  const sent = [window('src/a.ts', 1, ['const key = "sk_live_x";', 'use(key);'], ['const key = "[REDACTED]";', 'use(key);'])];

  it('refuses an edit over a redacted line, or one that writes the placeholder', () => {
    expect(() => refuseRedacted([edit(1, 1)], sent)).toThrow(/redacted secret/);
    expect(() => refuseRedacted([edit(2, 2, 'const k = "[REDACTED]";')], sent)).toThrow(/redacted secret/);
  });

  it('allows edits on other lines', () => {
    expect(() => refuseRedacted([edit(2, 2)], sent)).not.toThrow();
  });
});

describe('applyEdits', () => {
  it('replaces, inserts and deletes, keeping the final newline and CRLF endings', () => {
    expect(applyEdits('a\nb\nc\n', [edit(1, 1, 'A\nA2'), edit(3, 3, '')])).toBe('A\nA2\nb\n');
    expect(applyEdits('a\r\nb\r\n', [edit(2, 2, 'B\n')])).toBe('a\r\nB\r\n');
    expect(applyEdits('a\nb', [edit(2, 3, 'B')])).toBe('a\nB');
  });
});
