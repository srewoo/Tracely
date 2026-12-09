import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { isNotFound, writeJsonAtomic } from '../fsutil';
import { log } from '../log';
import { tracelyHome } from '../paths';
import type { Definition } from '../analysis/symbols';
import { isTestFile } from '../analysis/tests';
import type { FileHits } from './rank';

/**
 * Identifier-aware retrieval. `git grep` needs the symptom's exact words to appear in code; bug reports
 * say "can't log in" where code says `authenticate` or `SessionController`. This ranks files by BM25
 * over their path segments and the split names of the functions they define, after light stemming and
 * a small table of how bug-report words are usually spelled in code. It is lexical, not embeddings:
 * no model call, no cost, and it works offline.
 */

const symbolsPath = (repoId: string): string => join(tracelyHome(), 'maps', `${repoId}.symbols.json`);

const SymbolFileSchema = z.object({
  key: z.string(),
  /** file → [definition name, line] */
  defs: z.record(z.string(), z.array(z.tuple([z.string(), z.number().int().positive()]))),
});
export type SymbolFile = z.infer<typeof SymbolFileSchema>;

export async function saveSymbols(repoId: string, key: string, defs: readonly Definition[]): Promise<void> {
  const byFile: Record<string, Array<[string, number]>> = {};
  for (const d of defs) {
    if (isTestFile(d.file)) continue;
    (byFile[d.file] ??= []).push([d.name, d.line]);
  }
  await writeJsonAtomic(symbolsPath(repoId), { key, defs: byFile });
}

export async function loadSymbols(repoId: string): Promise<SymbolFile | null> {
  try {
    return SymbolFileSchema.parse(JSON.parse(await readFile(symbolsPath(repoId), 'utf8')));
  } catch (err) {
    if (!isNotFound(err)) log('warn', 'discarding unreadable symbol index', err);
    return null;
  }
}

/** How things a user reports are usually named in code. Plain words; stemmed when the table is built. */
const SYNONYM_WORDS: Readonly<Record<string, readonly string[]>> = {
  login: ['auth', 'authenticate', 'signin', 'session', 'credential'],
  signin: ['auth', 'login', 'session'],
  logout: ['signout', 'session'],
  signup: ['register', 'create', 'account'],
  register: ['signup', 'account'],
  password: ['passwd', 'credential', 'hash', 'reset'],
  pay: ['payment', 'checkout', 'charge', 'billing', 'invoice'],
  payment: ['pay', 'checkout', 'charge', 'billing', 'invoice'],
  checkout: ['order', 'cart', 'payment'],
  cart: ['basket', 'checkout', 'item'],
  price: ['amount', 'total', 'cost'],
  discount: ['coupon', 'promo', 'voucher'],
  coupon: ['discount', 'promo', 'voucher'],
  email: ['mail', 'notify', 'smtp'],
  notification: ['email', 'mail', 'alert', 'push'],
  upload: ['file', 'attachment', 'storage', 'multipart'],
  download: ['export', 'file', 'stream'],
  delete: ['remove', 'destroy', 'drop'],
  remove: ['delete', 'destroy'],
  save: ['persist', 'store', 'update', 'write'],
  edit: ['update', 'patch', 'modify'],
  search: ['query', 'find', 'filter'],
  filter: ['query', 'where', 'search'],
  sort: ['order', 'compare'],
  pagination: ['paginate', 'offset', 'limit', 'cursor'],
  permission: ['role', 'authorize', 'policy', 'access', 'guard'],
  access: ['permission', 'authorize', 'role'],
  profile: ['user', 'account', 'settings'],
  settings: ['config', 'preference', 'option'],
  timeout: ['retry', 'deadline', 'timer'],
  slow: ['cache', 'query', 'batch'],
  date: ['time', 'timezone', 'format'],
  translation: ['i18n', 'locale', 'language'],
  language: ['i18n', 'locale', 'translation'],
};

let synonyms: Map<string, string[]> | null = null;
function synonymsOf(term: string): readonly string[] {
  synonyms ??= new Map(Object.entries(SYNONYM_WORDS).map(([k, v]) => [stem(k), v.map(stem)]));
  return synonyms.get(term) ?? [];
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'when', 'from', 'into', 'not', 'but', 'can', 'get', 'set', 'new', 'all', 'any',
  'user', 'some', 'are', 'was', 'have', 'has', 'does', 'its', 'you', 'after', 'before', 'then', 'again', 'still', 'work', 'error', 'issu', 'bug', 'fail',
  'index', 'main', 'src', 'lib', 'app', 'util', 'test', 'handl', 'func', 'init']);

/** Very light suffix stripping, enough that "payments", "paying" and "paid" meet "pay"-ish stems. */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length <= 3) return w;
  for (const suffix of ['ations', 'ation', 'ings', 'ing', 'ers', 'ies', 'ied', 'ed', 'es', 'er', 'ly', 's', 'e', 'y']) {
    if (w.length - suffix.length >= 3 && w.endsWith(suffix)) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  return w;
}

/** "placeOrderService" / "place_order" / "HTTPServer" → ["place", "order", "service"], stemmed. */
export function splitIdentifier(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((p) => p.length >= 3 && !/^\d+$/.test(p))
    .map(stem)
    .filter((p) => p.length >= 3 && !STOP.has(p));
}

/** The query: the symptom's words, stemmed, each with its usual code spellings at a lower weight. */
export function queryTerms(text: string): Map<string, number> {
  const terms = new Map<string, number>();
  const add = (t: string, w: number): void => { if (!STOP.has(t)) terms.set(t, Math.max(terms.get(t) ?? 0, w)); };
  for (const word of text.match(/[A-Za-z][A-Za-z0-9_]{2,}/g) ?? []) {
    for (const part of splitIdentifier(word)) {
      add(part, 1);
      for (const syn of synonymsOf(part)) add(syn, 0.5);
    }
  }
  return terms;
}

interface Doc { readonly file: string; readonly tokens: Map<string, number>; readonly length: number; readonly lines: Map<string, number> }

function documents(index: SymbolFile): Doc[] {
  return Object.entries(index.defs).map(([file, defs]) => {
    const tokens = new Map<string, number>();
    const lines = new Map<string, number>();
    const bump = (t: string, by: number): void => { tokens.set(t, (tokens.get(t) ?? 0) + by); };
    // Path segments weigh more than any one function name: a file named after the feature is a strong signal.
    for (const t of splitIdentifier(file.replace(/\.[a-z0-9]+$/i, ''))) bump(t, 2);
    for (const [name, line] of defs) {
      for (const t of splitIdentifier(name)) {
        bump(t, 1);
        if (!lines.has(t)) lines.set(t, line);
      }
    }
    let length = 0;
    for (const n of tokens.values()) length += n;
    return { file, tokens, length, lines };
  });
}

const MIN_PREFIX = 4;

export function termsMatch(query: string, token: string): boolean {
  if (query === token) return true;
  if (query.length < MIN_PREFIX || token.length < MIN_PREFIX) return false;
  return token.startsWith(query) || query.startsWith(token);
}

const K1 = 1.2;
const B = 0.75;
const MAX_RESULTS = 12;
const MAX_LINES = 6;

/**
 * Files ranked by how well their names and definitions match the symptom. Each hit carries the lines
 * of the matching definitions, so windows open on the right functions.
 */
export function rankBySymbols(index: SymbolFile, text: string): FileHits[] {
  const query = queryTerms(text);
  if (query.size === 0) return [];
  const docs = documents(index);
  if (docs.length === 0) return [];
  const avg = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
  // Stems disagree across word forms (authenticate / authentication), so a query term also matches
  // code tokens it is a prefix of, or that are a prefix of it, once both are long enough to be specific.
  const vocab = new Set(docs.flatMap((d) => [...d.tokens.keys()]));
  const matches = new Map<string, string[]>();
  for (const term of query.keys()) matches.set(term, [...vocab].filter((t) => termsMatch(term, t)));
  const df = new Map<string, number>();
  for (const [term, toks] of matches) df.set(term, docs.filter((d) => toks.some((t) => d.tokens.has(t))).length);
  const hits: FileHits[] = [];
  for (const d of docs) {
    let score = 0;
    const lines = new Set<number>();
    for (const [term, weight] of query) {
      const toks = (matches.get(term) ?? []).filter((t) => d.tokens.has(t));
      const tf = toks.reduce((n, t) => n + (d.tokens.get(t) ?? 0), 0);
      if (!tf) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += weight * idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * d.length) / avg)));
      for (const t of toks) {
        const line = d.lines.get(t);
        if (line !== undefined && lines.size < MAX_LINES) lines.add(line);
      }
    }
    // Synonyms count at half weight, so a direct match on the user's own word still ranks first.
    if (score > 0) hits.push({ file: d.file, score, lines: lines.size > 0 ? [...lines].sort((a, b) => a - b) : [1] });
  }
  return hits.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file)).slice(0, MAX_RESULTS);
}

/** Share of the best grep score the best symbol match is worth: grep's exact matches stay ahead. */
const SYMBOL_SHARE = 0.6;

/** Symbol hits rescaled onto the grep scale, so the two can be merged into one ranking. */
export function scaleSymbolHits(symbolHits: readonly FileHits[], grepTop: number): FileHits[] {
  const top = symbolHits[0]?.score ?? 0;
  if (top <= 0) return [];
  const scale = (grepTop > 0 ? grepTop : 1) * SYMBOL_SHARE / top;
  return symbolHits.map((h) => ({ ...h, score: h.score * scale }));
}
