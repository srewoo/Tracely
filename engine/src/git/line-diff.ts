import { compact } from './compact';
import { markChanges } from './edit-script';

/** A run of lines that changed. Positions are 0-based; a count of 0 means lines were only added or only removed. */
export interface Change {
  readonly oldAt: number;
  readonly oldCount: number;
  readonly newAt: number;
  readonly newCount: number;
}

/** Lines with their newline kept, so a missing one at the end of a file counts as a difference. */
export function splitLines(text: string): string[] {
  const lines = text.split(/(?<=\n)/);
  return lines.length === 1 && lines[0] === '' ? [] : lines;
}

/** What changed between two lists of lines, with each change placed where Git would place it. */
export function diffLines(before: readonly string[], after: readonly string[]): Change[] {
  const ids = new Map<string, number>();
  const number = (lines: readonly string[]): Int32Array => Int32Array.from(lines, (l) => {
    const known = ids.get(l);
    if (known !== undefined) return known;
    ids.set(l, ids.size);
    return ids.size - 1;
  });
  const [a, b] = [number(before), number(after)];
  const [removed, added] = [new Uint8Array(a.length + 1), new Uint8Array(b.length + 1)];
  markChanges(a, b, ids.size, removed, added);
  compact({ lines: before, ids: a, changed: removed }, { lines: after, ids: b, changed: added });
  compact({ lines: after, ids: b, changed: added }, { lines: before, ids: a, changed: removed });
  const out: Change[] = [];
  for (let x = 0, y = 0; x < a.length || y < b.length;) {
    if (!removed[x] && !added[y]) { x++; y++; continue; }
    const [oldAt, newAt] = [x, y];
    while (x < a.length && removed[x]) x++;
    while (y < b.length && added[y]) y++;
    out.push({ oldAt, oldCount: x - oldAt, newAt, newCount: y - newAt });
  }
  return out;
}
