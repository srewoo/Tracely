import type { Finding, Severity } from '@tracely/shared';

/**
 * Scans report one pattern once per function: "intcomma crashes on large integers", "ordinal crashes
 * on large integers", and so on down the file. Those are one problem with several locations, so they
 * become one finding that cites every place, and the list is ordered so the strongest findings lead.
 */

const STOP = new Set(['a', 'an', 'the', 'on', 'in', 'of', 'for', 'to', 'too', 'and', 'or', 'is', 'are', 'be', 'with', 'when', 'at', 'by', 'its', 'it', 'can', 'may', 'from', 'into']);
const MIN_WORDS = 3;
const SIMILAR = 0.75;
/** Leading words checked for a code name: subjects come first ("OneOf exhausts…", "intcomma crashes…"). */
const SUBJECT_WORDS = 2;
const MAX_EVIDENCE = 6;

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const looksLikeCode = (word: string): boolean => /[_.()$]|[a-z][A-Z]/.test(word);

/** The words of a title that describe the problem, without the name of the function it was found in. */
export function problemWords(f: Finding): Set<string> {
  const code = f.evidence.map((e) => e.excerpt).join('\n');
  const words = f.title.split(/\s+/).filter(Boolean);
  const kept = words.filter((w, i) => {
    const bare = w.replace(/^[^\w$]+|[^\w$()]+$/g, '');
    if (!bare) return false;
    if (looksLikeCode(bare)) return false;
    // A leading word that appears in the cited code is the function or type the finding is about.
    if (i < SUBJECT_WORDS && new RegExp(`(^|[^\\w$])${escapeRegex(bare)}($|[^\\w$])`).test(code)) return false;
    return true;
  });
  return new Set(kept.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, '')).filter((w) => w && !STOP.has(w)));
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let both = 0;
  for (const w of a) if (b.has(w)) both += 1;
  const union = a.size + b.size - both;
  return union === 0 ? 0 : both / union;
}

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { critical: 3, high: 2, medium: 1, low: 0 };
const CONFIDENCE_RANK: Readonly<Record<Finding['confidence'], number>> = { high: 2, medium: 1, low: 0 };

/** Strongest first: severity, then confidence, then checked by a second review, then a static rule's certainty. */
export function compareFindings(a: Finding, b: Finding): number {
  return (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    || (CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence])
    || (Number(b.doubleChecked ?? false) - Number(a.doubleChecked ?? false))
    || (Number(b.evidence[0]?.type === 'static') - Number(a.evidence[0]?.type === 'static'));
}

const sameKind = (a: Finding, b: Finding): boolean => (a.evidence[0]?.type === 'static') === (b.evidence[0]?.type === 'static');

function merge(primary: Finding, others: readonly Finding[]): Finding {
  if (others.length === 0) return primary;
  const evidence = [...primary.evidence];
  for (const o of others) {
    for (const e of o.evidence) {
      if (evidence.length >= MAX_EVIDENCE) break;
      if (!evidence.some((x) => x.file === e.file && x.startLine === e.startLine)) evidence.push(e);
    }
  }
  const places = others.map((o) => `${o.title.split(/\s+/)[0] ?? ''} (line ${o.evidence[0]?.startLine ?? '?'})`).join(', ');
  return {
    ...primary,
    evidence,
    summary: `${primary.summary}\n\nThe same problem was reported in ${others.length} more place${others.length === 1 ? '' : 's'}: ${places}.`,
  };
}

/** Merges findings that describe the same problem in the same file, then orders the list strongest first. */
export function groupAndRank(findings: readonly Finding[]): Finding[] {
  const sorted = [...findings].sort(compareFindings);
  const words = new Map(sorted.map((f) => [f, problemWords(f)]));
  const used = new Set<Finding>();
  const out: Finding[] = [];
  for (const f of sorted) {
    if (used.has(f)) continue;
    used.add(f);
    const mine = words.get(f) ?? new Set<string>();
    const file = f.evidence[0]?.file;
    const dupes = mine.size < MIN_WORDS ? [] : sorted.filter((o) => !used.has(o) && o.evidence[0]?.file === file && sameKind(f, o)
      && jaccard(mine, words.get(o) ?? new Set()) >= SIMILAR);
    for (const d of dupes) used.add(d);
    out.push(merge(f, dupes));
  }
  return out;
}
