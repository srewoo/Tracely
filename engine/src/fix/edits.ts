import { z } from 'zod';
import { TracelyError, hiddenChars } from '@tracely/shared';
import type { FileWindow } from '../investigate/windows';

export const MAX_EDITS = 6;
const MAX_REPLACEMENT_LINES = 200;
const MAX_REPLACEMENT_CHARS = 8000;

const EditSchema = z.object({
  file: z.string().min(1).max(1024),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  replacement: z.string().max(MAX_REPLACEMENT_CHARS),
}).strict();
const FixOutputSchema = z.object({
  edits: z.array(EditSchema).min(1).max(MAX_EDITS),
  explanation: z.string().trim().min(1).max(2000),
}).strict();

export type Edit = z.infer<typeof EditSchema>;
export type FixOutput = z.infer<typeof FixOutputSchema>;

/** A sent excerpt, both as redacted for the model and as it is on disk. */
export interface SentWindow {
  readonly safe: FileWindow;
  readonly original: readonly string[];
}

const invalid = (why: string): TracelyError => new TracelyError('MODEL_OUTPUT_INVALID', `The model's fix couldn't be used: ${why}.`);

/** Lines in the file, not counting the empty piece after a final newline. */
export const lineCount = (lines: readonly string[]): number => (lines[lines.length - 1] === '' ? lines.length - 1 : lines.length);

const covers = (w: SentWindow, e: Edit): boolean => w.safe.file === e.file && w.safe.startLine <= e.startLine && w.safe.startLine + w.safe.lines.length - 1 >= e.endLine;

function checkRange(edit: Edit, sent: readonly SentWindow[]): void {
  if (!sent.some((w) => w.safe.file === edit.file)) throw invalid('it edits a file that was not sent');
  if (edit.endLine < edit.startLine || !sent.some((w) => covers(w, edit))) throw invalid('it edits lines outside the excerpts sent');
}

function checkOverlap(edits: readonly Edit[]): void {
  const sorted = [...edits].sort((a, b) => a.file.localeCompare(b.file) || a.startLine - b.startLine);
  sorted.forEach((e, i) => {
    const prev = sorted[i - 1];
    if (prev && prev.file === e.file && e.startLine <= prev.endLine) throw invalid('two edits overlap');
  });
}

const counts = (text: string): Map<string, number> => hiddenChars(text).reduce((m, ch) => m.set(ch, (m.get(ch) ?? 0) + 1), new Map<string, number>());

/** A fix may keep an invisible character the lines already had, but never add one: nobody could review it. */
function checkHidden(edit: Edit, sent: readonly SentWindow[]): void {
  const window = sent.find((w) => covers(w, edit));
  const replaced = window?.original.slice(edit.startLine - window.safe.startLine, edit.endLine - window.safe.startLine + 1) ?? [];
  // A CR that ends a line is part of its line ending.
  const had = counts(replaced.map((l) => l.replace(/\r$/, '')).join('\n'));
  const lone = edit.replacement.replace(/\r(?=\n|$)/g, '').includes('\r');
  if (lone || [...counts(edit.replacement.replace(/\r(?=\n|$)/g, ''))].some(([ch, n]) => n > (had.get(ch) ?? 0))) {
    throw invalid('it adds invisible or direction-changing characters');
  }
}

/** Schema, file, range, overlap and size checks. Anything else is rejected. */
export function validateOutput(raw: unknown, sent: readonly SentWindow[]): FixOutput {
  const parsed = FixOutputSchema.safeParse(raw);
  if (!parsed.success) throw invalid('it did not match the expected shape');
  for (const edit of parsed.data.edits) {
    checkRange(edit, sent);
    checkHidden(edit, sent);
    const lines = edit.replacement.split('\n');
    if (lines.length > MAX_REPLACEMENT_LINES) throw invalid('a replacement is too long');
    if (edit.replacement && lines.every((l) => l === '' || /^\d+\| /.test(l))) throw invalid('it copied the line numbers into the code');
  }
  checkOverlap(parsed.data.edits);
  return parsed.data;
}

/** The replacement would write the placeholder over a real secret, so such an edit is refused outright. */
export function refuseRedacted(edits: readonly Edit[], sent: readonly SentWindow[]): void {
  for (const edit of edits) {
    const touchesSecret = sent.filter((w) => covers(w, edit)).some((w) => w.safe.lines.some((line, i) => {
      const n = w.safe.startLine + i;
      return n >= edit.startLine && n <= edit.endLine && line !== w.original[i];
    }));
    if (touchesSecret || edit.replacement.includes('[REDACTED')) {
      throw new TracelyError('BAD_REQUEST', `The fix would rewrite a redacted secret in ${edit.file} (lines ${edit.startLine}-${edit.endLine}), so Tracely refused it. Move the secret out of the code, or make this change by hand.`);
    }
  }
}

/** The new content of one file. Keeps CRLF line endings and the final newline as they were. */
export function applyEdits(content: string, edits: readonly Edit[]): string {
  const lines = content.split('\n');
  const total = lineCount(lines);
  for (const edit of [...edits].sort((a, b) => b.startLine - a.startLine)) {
    if (edit.startLine > total) throw invalid('it edits lines past the end of the file');
    const end = Math.min(edit.endLine, total);
    const crlf = lines[edit.startLine - 1]?.endsWith('\r') ?? false;
    const body = edit.replacement === '' ? [] : edit.replacement.replace(/\r?\n$/, '').split('\n');
    lines.splice(edit.startLine - 1, end - edit.startLine + 1, ...body.map((l) => (crlf ? `${l.replace(/\r$/, '')}\r` : l)));
  }
  return lines.join('\n');
}
