import { diffLines, splitLines, type Change } from './line-diff';

const CONTEXT = 3;
const NO_NEWLINE = '\\ No newline at end of file\n';

const row = (mark: string, line: string): string => (line.endsWith('\n') ? `${mark}${line}` : `${mark}${line}\n${NO_NEWLINE}`);
const span = (at: number, count: number): string => `${count === 0 ? at : at + 1}${count === 1 ? '' : `,${count}`}`;
/** Git quotes a name that holds a tab, newline, quote or backslash. */
const quoted = (name: string): string => (/["\\\n\t]/.test(name) ? JSON.stringify(name) : name);

function groups(changes: readonly Change[]): Change[][] {
  const out: Change[][] = [];
  for (const c of changes) {
    const last = out.at(-1);
    const previous = last?.at(-1);
    if (last && previous && c.oldAt - (previous.oldAt + previous.oldCount) <= 2 * CONTEXT) last.push(c);
    else out.push([c]);
  }
  return out;
}

function hunk(before: readonly string[], after: readonly string[], changes: readonly Change[]): string {
  const [first, last] = [changes[0], changes.at(-1)];
  if (!first || !last) return '';
  const lead = Math.min(CONTEXT, first.oldAt);
  const oldEnd = Math.min(before.length, last.oldAt + last.oldCount + CONTEXT);
  const tail = oldEnd - (last.oldAt + last.oldCount);
  const [oldStart, newStart] = [first.oldAt - lead, first.newAt - lead];
  let body = '';
  let at = oldStart;
  for (const c of changes) {
    for (; at < c.oldAt; at++) body += row(' ', before[at] ?? '');
    for (; at < c.oldAt + c.oldCount; at++) body += row('-', before[at] ?? '');
    for (let n = c.newAt; n < c.newAt + c.newCount; n++) body += row('+', after[n] ?? '');
  }
  for (; at < oldEnd; at++) body += row(' ', before[at] ?? '');
  const newEnd = last.newAt + last.newCount + tail;
  return `@@ -${span(oldStart, oldEnd - oldStart)} +${span(newStart, newEnd - newStart)} @@\n${body}`;
}

/** A patch for one file that `git apply` accepts. */
export function unifiedPatch(file: string, before: string, after: string): string {
  const [a, b] = [splitLines(before), splitLines(after)];
  const names = [quoted(`a/${file}`), quoted(`b/${file}`)] as const;
  const end = /\s/.test(file) ? '\t' : '';
  return `diff --git ${names[0]} ${names[1]}\n--- ${names[0]}${end}\n+++ ${names[1]}${end}\n${groups(diffLines(a, b)).map((g) => hunk(a, b, g)).join('')}`;
}

export interface FilePatch {
  readonly file: string;
  readonly hunks: ReadonlyArray<{ readonly oldStart: number; readonly oldCount: number; readonly lines: readonly string[] }>;
}

const unquoted = (name: string): string => {
  const plain = name.replace(/\t$/, '');
  return (plain.startsWith('"') ? String(JSON.parse(plain)) : plain).replace(/^[ab]\//, '');
};

/** Reads a patch made by `unifiedPatch`. Anything else in it, such as a rename or a new file, is an error. */
export function parsePatch(patch: string): FilePatch[] {
  const out: Array<{ file: string; hunks: Array<{ oldStart: number; oldCount: number; lines: string[] }> }> = [];
  const rows = patch.split('\n');
  if (rows.pop() !== '') throw new Error('the patch is cut off');
  for (let at = 0; at < rows.length;) {
    const [header = '', from = '', to = ''] = rows.slice(at, at + 3);
    if (!header.startsWith('diff --git ') || !from.startsWith('--- ') || !to.startsWith('+++ ')) throw new Error('the patch does more than change text');
    const file = unquoted(to.slice(4));
    if (unquoted(from.slice(4)) !== file) throw new Error('the patch renames a file');
    const entry = { file, hunks: [] as Array<{ oldStart: number; oldCount: number; lines: string[] }> };
    out.push(entry);
    for (at += 3; at < rows.length && !rows[at]?.startsWith('diff --git ');) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(rows[at++] ?? '');
      if (!m) throw new Error('the patch is damaged');
      let [oldLeft, newLeft] = [Number(m[2] ?? 1), Number(m[3] ?? 1)];
      const oldCount = oldLeft;
      const lines: string[] = [];
      while (oldLeft > 0 || newLeft > 0 || rows[at]?.startsWith('\\')) {
        const line = rows[at++];
        if (line === undefined) throw new Error('the patch is cut off');
        const mark = line[0] ?? '';
        if (mark === '\\') { lines.push(`${lines.pop() ?? ''}`.slice(0, -1)); continue; }
        if (!' -+'.includes(mark) || mark === '') throw new Error('the patch is damaged');
        if (mark !== '+') oldLeft--;
        if (mark !== '-') newLeft--;
        lines.push(`${line}\n`);
      }
      entry.hunks.push({ oldStart: oldCount === 0 ? Number(m[1]) : Number(m[1]) - 1, oldCount, lines });
    }
  }
  return out;
}

/** Applies a file's hunks at exactly the lines they name. Null when the content there is not what the patch expects. */
export function applyPatch(before: string, patch: FilePatch): string | null {
  const old = splitLines(before);
  let out = '';
  let at = 0;
  for (const h of patch.hunks) {
    if (h.oldStart < at) return null;
    out += old.slice(at, h.oldStart).join('');
    at = h.oldStart;
    for (const line of h.lines) {
      if (line[0] === '+') { out += line.slice(1); continue; }
      if (old[at] !== line.slice(1)) return null;
      if (line[0] === ' ') out += old[at] ?? '';
      at++;
    }
  }
  return out + old.slice(at).join('');
}
