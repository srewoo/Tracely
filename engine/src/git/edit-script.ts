/**
 * Which lines differ between two files, chosen the way Git's own diff ("xdiff") chooses them: Myers'
 * algorithm working from both ends, after setting aside lines too common to say anything about position.
 * Kept close to the original so changed lines match what `git diff` and code hosts show.
 */
const SNAKE = 20;
const HEURISTIC_MIN = 256;
const HEURISTIC_FACTOR = 4;
const MAX_EQUAL = 1024;
const SCAN_WINDOW = 100;
const DISCARD_RUN = 4;
const FAR = 0x7fffffff;

function roughSqrt(n: number): number {
  let root = 1;
  for (let left = n; left > 0; left >>= 2) root <<= 1;
  return root;
}

/** Lines still in play on one side: their ids, and where each was in the file. */
interface Side { readonly ids: Int32Array; readonly at: Int32Array; readonly changed: Uint8Array }

const UNIQUE = 0;
const COMMON = 2;

/** Whether a very common line sits among lines that have no match at all, and so is best counted as changed too. */
function amongChanged(kind: Uint8Array, i: number, first: number, last: number): boolean {
  const count = (step: 1 | -1): { unique: number; common: number } => {
    const end = step < 0 ? Math.max(first, i - SCAN_WINDOW) : Math.min(last, i + SCAN_WINDOW);
    let [unique, common] = [0, 1];
    for (let at = i + step; step < 0 ? at >= end : at <= end; at += step) {
      if (kind[at] === UNIQUE) unique++;
      else if (kind[at] === COMMON) common++;
      else break;
    }
    return { unique, common };
  };
  const [before, after] = [count(-1), count(1)];
  if (before.unique === 0 || after.unique === 0) return false;
  const common = before.common + after.common;
  return common * DISCARD_RUN < common + before.unique + after.unique;
}

/** Marks lines without a counterpart as changed and returns the rest. */
function keepUseful(ids: Int32Array, first: number, last: number, countInOther: Int32Array, changed: Uint8Array): Side {
  const limit = Math.min(roughSqrt(ids.length), MAX_EQUAL);
  const kind = new Uint8Array(ids.length);
  for (let i = first; i <= last; i++) {
    const n = countInOther[ids[i] ?? 0] ?? 0;
    kind[i] = n === 0 ? UNIQUE : n >= limit ? COMMON : 1;
  }
  const at: number[] = [];
  for (let i = first; i <= last; i++) {
    if (kind[i] === 1 || (kind[i] === COMMON && !amongChanged(kind, i, first, last))) at.push(i);
    else changed[i] = 1;
  }
  return { ids: Int32Array.from(at, (i) => ids[i] ?? 0), at: Int32Array.from(at), changed };
}

interface Box { readonly off1: number; readonly lim1: number; readonly off2: number; readonly lim2: number }
interface Split { readonly i1: number; readonly i2: number; readonly exactLow: boolean; readonly exactHigh: boolean }

/** Furthest points reached per diagonal, searching forward from the start and backward from the end. */
class Search {
  private readonly forward: Int32Array;
  private readonly backward: Int32Array;
  private readonly mid: number;
  private readonly maxCost: number;

  constructor(private readonly a: Side, private readonly b: Side) {
    const diagonals = a.ids.length + b.ids.length + 3;
    this.forward = new Int32Array(2 * diagonals + 2);
    this.backward = new Int32Array(2 * diagonals + 2);
    this.mid = b.ids.length + 1;
    this.maxCost = Math.max(roughSqrt(diagonals), 256);
  }

  run(start: Box, exact: boolean): void {
    const [x, y] = [this.a.ids, this.b.ids];
    let { off1, lim1, off2, lim2 } = start;
    while (off1 < lim1 && off2 < lim2 && x[off1] === y[off2]) { off1++; off2++; }
    while (off1 < lim1 && off2 < lim2 && x[lim1 - 1] === y[lim2 - 1]) { lim1--; lim2--; }
    if (off1 === lim1) for (; off2 < lim2; off2++) this.b.changed[this.b.at[off2] ?? 0] = 1;
    else if (off2 === lim2) for (; off1 < lim1; off1++) this.a.changed[this.a.at[off1] ?? 0] = 1;
    else {
      const s = this.split({ off1, lim1, off2, lim2 }, exact);
      this.run({ off1, lim1: s.i1, off2, lim2: s.i2 }, s.exactLow);
      this.run({ off1: s.i1, lim1, off2: s.i2, lim2 }, s.exactHigh);
    }
  }

  private split(box: Box, exact: boolean): Split {
    const { off1, lim1, off2, lim2 } = box;
    const [f, b, m, x, y] = [this.forward, this.backward, this.mid, this.a.ids, this.b.ids];
    const f0 = off1 - off2;
    const b0 = lim1 - lim2;
    const [low, high] = [off1 - lim2, lim1 - off2];
    const odd = ((f0 - b0) & 1) !== 0;
    let [fMin, fMax, bMin, bMax] = [f0, f0, b0, b0];
    f[m + f0] = off1;
    b[m + b0] = lim1;
    for (let cost = 1; ; cost++) {
      let snake = false;
      if (fMin > low) f[m + --fMin - 1] = -1; else fMin++;
      if (fMax < high) f[m + ++fMax + 1] = -1; else fMax--;
      for (let d = fMax; d >= fMin; d -= 2) {
        const from = Math.max((f[m + d - 1] ?? 0) + 1, f[m + d + 1] ?? 0);
        let i = from;
        while (i < lim1 && i - d < lim2 && x[i] === y[i - d]) i++;
        if (i - from > SNAKE) snake = true;
        f[m + d] = i;
        if (odd && bMin <= d && d <= bMax && (b[m + d] ?? 0) <= i) return { i1: i, i2: i - d, exactLow: true, exactHigh: true };
      }
      if (bMin > low) b[m + --bMin - 1] = FAR; else bMin++;
      if (bMax < high) b[m + ++bMax + 1] = FAR; else bMax--;
      for (let d = bMax; d >= bMin; d -= 2) {
        const from = Math.min(b[m + d - 1] ?? 0, (b[m + d + 1] ?? 0) - 1);
        let i = from;
        while (i > off1 && i - d > off2 && x[i - 1] === y[i - d - 1]) i--;
        if (from - i > SNAKE) snake = true;
        b[m + d] = i;
        if (!odd && fMin <= d && d <= fMax && i <= (f[m + d] ?? 0)) return { i1: i, i2: i - d, exactLow: true, exactHigh: true };
      }
      if (exact) continue;
      const reached = { fMin, fMax, bMin, bMax, f0, b0 };
      const good = snake && cost > HEURISTIC_MIN ? this.goodSnake(box, reached, cost) : null;
      if (good) return good;
      if (cost >= this.maxCost) return this.furthest(box, reached);
    }
  }

  /** When the search gets long, a diagonal that is well ahead and ends in a long match is good enough. */
  private goodSnake(box: Box, r: Reached, cost: number): Split | null {
    const { off1, lim1, off2, lim2 } = box;
    const [x, y] = [this.a.ids, this.b.ids];
    const matches = (i1: number, i2: number): boolean => {
      for (let k = 0; k < SNAKE; k++) if (x[i1 + k] !== y[i2 + k]) return false;
      return true;
    };
    let best = 0;
    let split: Split | null = null;
    for (let d = r.fMax; d >= r.fMin; d -= 2) {
      const i1 = this.forward[this.mid + d] ?? 0;
      const i2 = i1 - d;
      const gain = i1 - off1 + (i2 - off2) - Math.abs(d - r.f0);
      if (gain > HEURISTIC_FACTOR * cost && gain > best && off1 + SNAKE <= i1 && i1 < lim1 && off2 + SNAKE <= i2 && i2 < lim2 && matches(i1 - SNAKE, i2 - SNAKE)) {
        [best, split] = [gain, { i1, i2, exactLow: true, exactHigh: false }];
      }
    }
    if (split) return split;
    for (let d = r.bMax; d >= r.bMin; d -= 2) {
      const i1 = this.backward[this.mid + d] ?? 0;
      const i2 = i1 - d;
      const gain = lim1 - i1 + (lim2 - i2) - Math.abs(d - r.b0);
      if (gain > HEURISTIC_FACTOR * cost && gain > best && off1 < i1 && i1 <= lim1 - SNAKE && off2 < i2 && i2 <= lim2 - SNAKE && matches(i1, i2)) {
        [best, split] = [gain, { i1, i2, exactLow: false, exactHigh: true }];
      }
    }
    return split;
  }

  /** Out of patience: split at whichever search got further. */
  private furthest({ off1, lim1, off2, lim2 }: Box, r: Reached): Split {
    let [ahead, ahead1] = [-1, -1];
    for (let d = r.fMax; d >= r.fMin; d -= 2) {
      let i1 = Math.min(this.forward[this.mid + d] ?? 0, lim1);
      if (lim2 < i1 - d) i1 = lim2 + d;
      if (ahead < 2 * i1 - d) [ahead, ahead1] = [2 * i1 - d, i1];
    }
    let [behind, behind1] = [FAR, FAR];
    for (let d = r.bMax; d >= r.bMin; d -= 2) {
      let i1 = Math.max(off1, this.backward[this.mid + d] ?? 0);
      if (i1 - d < off2) i1 = off2 + d;
      if (2 * i1 - d < behind) [behind, behind1] = [2 * i1 - d, i1];
    }
    return lim1 + lim2 - behind < ahead - (off1 + off2)
      ? { i1: ahead1, i2: ahead - ahead1, exactLow: true, exactHigh: false }
      : { i1: behind1, i2: behind - behind1, exactLow: false, exactHigh: true };
  }
}

interface Reached { readonly fMin: number; readonly fMax: number; readonly bMin: number; readonly bMax: number; readonly f0: number; readonly b0: number }

/** Marks the lines removed from `a` and added in `b`. Equal lines have equal ids, all below `idCount`. */
export function markChanges(a: Int32Array, b: Int32Array, idCount: number, removed: Uint8Array, added: Uint8Array): void {
  const [inA, inB] = [new Int32Array(idCount), new Int32Array(idCount)];
  for (const id of a) inA[id] = (inA[id] ?? 0) + 1;
  for (const id of b) inB[id] = (inB[id] ?? 0) + 1;
  let start = 0;
  let [endA, endB] = [a.length, b.length];
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const left = keepUseful(a, start, endA - 1, inB, removed);
  const right = keepUseful(b, start, endB - 1, inA, added);
  new Search(left, right).run({ off1: 0, lim1: left.ids.length, off2: 0, lim2: right.ids.length }, false);
}
