export interface Keyword {
  readonly term: string;
  readonly weight: number;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'when', 'then', 'from', 'into', 'after', 'before',
  'there', 'their', 'have', 'has', 'was', 'were', 'are', 'not', 'but', 'can', 'cant', 'does',
  'doesn', 'didn', 'isn', 'wasn', 'dont', 'its', 'you', 'your', 'they', 'them', 'user', 'users',
  'page', 'click', 'clicked', 'shows', 'show', 'showing', 'error', 'working', 'works', 'work',
  'broken', 'issue', 'bug', 'instead', 'should', 'would', 'could', 'still', 'just', 'some',
  'any', 'all', 'get', 'got', 'gets', 'also', 'only', 'even', 'every', 'what', 'which', 'while',
  'where', 'being', 'been', 'will', 'here', 'more', 'most', 'than', 'very', 'like', 'make',
]);

const QUOTED = /"([^"\n]{3,120})"|`([^`\n]{3,120})`|(?:^|[\s(])'([^'\n]{3,120})'(?=[\s).,:;!?]|$)/g;
const ROUTE = /(?:^|\s)(\/[\w\-./:{}]+)/g;
const CODE = /\b([A-Z]{1,6}[-_]?\d{2,6}|[1-5]\d{2})\b/g;
const IDENTIFIER = /\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+|[a-z][a-z0-9]*[A-Z][\w$]*|[A-Z][a-z0-9]+[A-Z][\w$]*|[A-Za-z][a-z0-9]*_[\w$]+)\b/g;
const WORD = /\b([A-Za-z]{4,})\b/g;
// A capitalized three-letter word mid-sentence is usually a type name: Map, Set, URL, Key.
const SHORT_TYPE = /(?<=[a-z,]\s)([A-Z][A-Za-z]{2})\b/g;

/** Quoted or dotted text only counts if it has a real word in it: not ":null," or "e.g". */
const meaningful = (term: string): boolean => /^[\w-]+$/.test(term) || (
  /[A-Za-z]{2,}/.test(term) && /^[\w$@/.-]/.test(term) && /[\w)\]]$/.test(term) && (term.match(/[^\w\s]/g)?.length ?? 0) <= term.length / 3);

export function extractKeywords(text: string, max = 12): Keyword[] {
  const found = new Map<string, Keyword>();
  const add = (raw: string | undefined, weight: number): void => {
    const term = raw?.trim();
    if (!term || term.length < 3 || term.length > 120 || !meaningful(term)) return;
    const key = term.toLowerCase();
    if (STOPWORDS.has(key)) return;
    const previous = found.get(key);
    if (!previous || previous.weight < weight) found.set(key, { term, weight });
  };
  for (const m of text.matchAll(QUOTED)) add(m[1] ?? m[2] ?? m[3], 3);
  for (const m of text.matchAll(ROUTE)) add(m[1], 3);
  for (const m of text.matchAll(CODE)) add(m[1], 3);
  for (const m of text.matchAll(IDENTIFIER)) if (!/^\w\.\w\.?$/.test(m[1] ?? '')) add(m[1], 2);
  for (const m of text.matchAll(WORD)) add(m[1], 1);
  for (const m of text.matchAll(SHORT_TYPE)) add(m[1], 1);
  return [...found.values()]
    .sort((a, b) => b.weight - a.weight || b.term.length - a.term.length)
    .slice(0, max);
}
