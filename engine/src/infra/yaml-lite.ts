/**
 * A small block-style YAML reader, just enough for Kubernetes manifests: maps, sequences, scalars, and line
 * numbers. Flow style ({} / []) and anchors are kept as plain scalar text; block scalars (| >) are skipped.
 * No YAML dependency is allowed, and a full parser is not needed to read a handful of keys.
 */
export interface YScalar { readonly kind: 'scalar'; readonly value: string; readonly line: number }
export interface YEntry { readonly key: string; readonly line: number; readonly value: YNode }
export interface YMap { readonly kind: 'map'; readonly entries: YEntry[]; readonly line: number }
export interface YSeq { readonly kind: 'seq'; readonly items: YNode[]; readonly line: number }
export type YNode = YScalar | YMap | YSeq;

interface Line { indent: number; text: string; no: number }

function stripComment(raw: string): string {
  let quote = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(raw[i - 1] ?? ''))) return raw.slice(0, i);
  }
  return raw;
}

function unquote(v: string): string {
  const t = v.trim();
  return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t;
}

const KEY = /^("[^"]*"|'[^']*'|[^\s:#"'-][^:]*?|-[^\s:][^:]*?):(?:\s+(.*))?$/;

/** `|` or `>`: the deeper lines that follow are text, not structure. */
const BLOCK = /^[|>][+-]?\d*$/;

class Reader {
  private i = 0;
  constructor(private readonly lines: Line[]) {}

  parse(): YNode | null {
    const first = this.lines[0];
    return first ? this.node(first.indent) : null;
  }

  private node(indent: number): YNode {
    const cur = this.lines[this.i] as Line;
    if (cur.text === '-' || cur.text.startsWith('- ')) return this.seq(indent);
    if (KEY.test(cur.text)) return this.map(indent);
    this.i++;
    return { kind: 'scalar', value: unquote(cur.text), line: cur.no };
  }

  private seq(indent: number): YSeq {
    const items: YNode[] = [];
    const line = (this.lines[this.i] as Line).no;
    for (let cur = this.lines[this.i]; cur && cur.indent === indent && (cur.text === '-' || cur.text.startsWith('- ')); cur = this.lines[this.i]) {
      const rest = cur.text.slice(1).trimStart();
      if (rest === '') {
        this.i++;
        const next = this.lines[this.i];
        items.push(next && next.indent > indent ? this.node(next.indent) : { kind: 'scalar', value: '', line: cur.no });
        continue;
      }
      if (BLOCK.test(rest)) {
        this.i++;
        items.push(this.inline(rest, indent, cur.no));
        continue;
      }
      // Re-read the item's content as if it started on its own line at its real column.
      this.lines[this.i] = { indent: indent + (cur.text.length - rest.length), text: rest, no: cur.no };
      items.push(this.node((this.lines[this.i] as Line).indent));
    }
    return { kind: 'seq', items, line };
  }

  private map(indent: number): YMap {
    const entries: YEntry[] = [];
    const line = (this.lines[this.i] as Line).no;
    for (let cur = this.lines[this.i]; cur && cur.indent === indent && !cur.text.startsWith('- ') && cur.text !== '-'; cur = this.lines[this.i]) {
      const m = KEY.exec(cur.text);
      if (!m) break;
      this.i++;
      const key = unquote(m[1] ?? '');
      const rest = (m[2] ?? '').trim();
      entries.push({ key, line: cur.no, value: rest === '' ? this.child(indent, cur.no) : this.inline(rest, indent, cur.no) });
    }
    return { kind: 'map', entries, line };
  }

  private inline(rest: string, indent: number, no: number): YNode {
    if (BLOCK.test(rest)) {
      while (this.lines[this.i] && (this.lines[this.i] as Line).indent > indent) this.i++;
      return { kind: 'scalar', value: '', line: no };
    }
    return { kind: 'scalar', value: unquote(rest), line: no };
  }

  private child(indent: number, no: number): YNode {
    const next = this.lines[this.i];
    if (next && next.indent > indent) return this.node(next.indent);
    // A sequence may sit at the same indent as its key.
    if (next && next.indent === indent && (next.text === '-' || next.text.startsWith('- '))) return this.seq(indent);
    return { kind: 'scalar', value: '', line: no };
  }
}

/** Parses one YAML document given as lines; `firstLine` is the 1-based file line of lines[0]. */
export function parseYaml(docLines: readonly string[], firstLine: number): YNode | null {
  const lines: Line[] = [];
  docLines.forEach((raw, idx) => {
    const text = stripComment(raw.replace(/\t/g, '  ')).trimEnd();
    if (text.trim() === '') return;
    lines.push({ indent: text.length - text.trimStart().length, text: text.trimStart(), no: firstLine + idx });
  });
  return new Reader(lines).parse();
}

export const asMap = (n: YNode | undefined): YMap | null => (n?.kind === 'map' ? n : null);
export const asSeq = (n: YNode | undefined): YSeq | null => (n?.kind === 'seq' ? n : null);

export function entry(n: YNode | undefined, key: string): YEntry | null {
  return asMap(n)?.entries.find((e) => e.key === key) ?? null;
}

export function pathEntry(n: YNode | undefined, ...keys: string[]): YEntry | null {
  let cur: YNode | undefined = n;
  let found: YEntry | null = null;
  for (const k of keys) {
    found = entry(cur, k);
    if (!found) return null;
    cur = found.value;
  }
  return found;
}

export const scalarOf = (n: YNode | undefined): string | null => (n?.kind === 'scalar' ? n.value : null);
