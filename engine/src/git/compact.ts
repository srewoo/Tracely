/**
 * Where a change is shown when several places are equally correct, such as a new function between two
 * others. The same choices as Git's own diff ("indent heuristic"), so changed lines match what people see.
 */
export interface Side {
  readonly lines: readonly string[];
  readonly ids: Int32Array;
  /** 1 for a changed line; one spare 0 at the end. */
  readonly changed: Uint8Array;
}

const MAX_SLIDING = 100;
const MAX_INDENT = 200;
const MAX_BLANKS = 20;

/** A run of changed lines, possibly empty, between two unchanged ones. */
class Group {
  start = 0;
  end = 0;

  constructor(private readonly side: Side) {
    while (side.changed[this.end]) this.end++;
  }

  get empty(): boolean { return this.start === this.end; }

  next(): boolean {
    if (this.end >= this.side.ids.length) return false;
    this.start = this.end + 1;
    for (this.end = this.start; this.side.changed[this.end];) this.end++;
    return true;
  }

  previous(): boolean {
    if (this.start === 0) return false;
    this.end = this.start - 1;
    for (this.start = this.end; this.start > 0 && this.side.changed[this.start - 1];) this.start--;
    return true;
  }

  down(): boolean {
    const { ids, changed } = this.side;
    if (this.end >= ids.length || ids[this.start] !== ids[this.end]) return false;
    changed[this.start++] = 0;
    changed[this.end++] = 1;
    while (changed[this.end]) this.end++;
    return true;
  }

  up(): boolean {
    const { ids, changed } = this.side;
    if (this.start === 0 || ids[this.start - 1] !== ids[this.end - 1]) return false;
    changed[--this.start] = 1;
    changed[--this.end] = 0;
    while (this.start > 0 && changed[this.start - 1]) this.start--;
    return true;
  }
}

/** Columns of leading space, or -1 for a blank line. */
function indentOf(line: string): number {
  let columns = 0;
  for (const c of line) {
    if (c === ' ') columns += 1;
    else if (c === '\t') columns += 8 - (columns % 8);
    else if (!/\s/.test(c)) return columns;
    if (columns >= MAX_INDENT) return MAX_INDENT;
  }
  return -1;
}

function neighbour(lines: readonly string[], from: number, step: 1 | -1): { indent: number; blanks: number } {
  let blanks = 0;
  for (let i = from; i >= 0 && i < lines.length; i += step) {
    const indent = indentOf(lines[i] ?? '');
    if (indent !== -1) return { indent, blanks };
    if (++blanks === MAX_BLANKS) return { indent: 0, blanks };
  }
  return { indent: -1, blanks };
}

interface Score { readonly indent: number; readonly penalty: number }

/** How good a place this is to split the file: before an outer, less indented line and after a blank one is best. */
function scoreSplit(lines: readonly string[], split: number): Score {
  const atEnd = split >= lines.length;
  const own = atEnd ? -1 : indentOf(lines[split] ?? '');
  const before = neighbour(lines, split - 1, -1);
  const after = neighbour(lines, split + 1, 1);
  const blanksAfter = own === -1 ? 1 + after.blanks : 0;
  const blanks = before.blanks + blanksAfter;
  let penalty = (before.indent === -1 && before.blanks === 0 ? 1 : 0) + (atEnd ? 21 : 0) - 30 * blanks + 6 * blanksAfter;
  const indent = own !== -1 ? own : after.indent;
  if (indent !== -1 && before.indent !== -1 && indent !== before.indent) {
    if (indent > before.indent) penalty += blanks ? 10 : -4;
    else if (after.indent !== -1 && after.indent > indent) penalty += blanks ? 17 : 24;
    else penalty += blanks ? 17 : 23;
  }
  return { indent, penalty };
}

const worse = (a: Score, b: Score): number => 60 * Math.sign(a.indent - b.indent) + a.penalty - b.penalty;

function bestEnd(side: Side, group: Group, earliest: number): number {
  const size = group.end - group.start;
  let best = -1;
  let bestScore: Score = { indent: 0, penalty: 0 };
  for (let end = Math.max(earliest, group.end - size - 1, group.end - MAX_SLIDING); end <= group.end; end++) {
    const [tail, head] = [scoreSplit(side.lines, end), scoreSplit(side.lines, end - size)];
    const score = { indent: tail.indent + head.indent, penalty: tail.penalty + head.penalty };
    if (best === -1 || worse(score, bestScore) <= 0) [best, bestScore] = [end, score];
  }
  return best;
}

/** Slides each change in `side` to its best place, keeping `other` in step. */
export function compact(side: Side, other: Side): void {
  const group = new Group(side);
  const partner = new Group(other);
  do {
    if (group.empty) continue;
    let earliest: number;
    let matching: boolean;
    let size: number;
    do {
      size = group.end - group.start;
      while (group.up()) partner.previous();
      earliest = group.end;
      matching = !partner.empty;
      while (group.down()) {
        partner.next();
        if (!partner.empty) matching = true;
      }
    } while (size !== group.end - group.start);
    if (group.end === earliest) continue;
    if (matching) {
      while (partner.empty && group.up()) partner.previous();
    } else {
      const end = bestEnd(side, group, earliest);
      while (group.end > end && group.up()) partner.previous();
    }
  } while (group.next() && partner.next());
}
