import type { SyntaxNode } from './parser';
import { callSite, isPlainLiteral } from './security-ast';
import { CONSTANT, FROM_REQUEST, originOf } from './sql-values';

/**
 * Query builders interpolate pieces of SQL they built elsewhere (`${filterQuery}`, placeholders($n)) and
 * bind the values separately. Such a piece is "built in one place and run in another", which the SQL rule
 * leaves to the model review. A value inside quotes is never a piece of SQL.
 */
const FRAGMENT_NAME = /(query|clause|sql|placeholders?|filters?|where|joins?|conditions?)$/i;
const JOINED_PARTS = /^strings\.Join\(\s*(where|set|sets|clauses|conditions)\b/;

const named = (n: SyntaxNode): SyntaxNode[] => n.namedChildren.filter((c): c is SyntaxNode => c !== null);

function isFragment(n: SyntaxNode): boolean {
  if (FROM_REQUEST.test(n.text)) return false;
  if (isPlainLiteral(n) || CONSTANT.test(n.text)) return true;
  if (n.type === 'ternary_expression' || n.type === 'conditional_expression') return named(n).slice(1).every(isFragment);
  const call = callSite(n);
  if (call) return FRAGMENT_NAME.test(call.name) || JOINED_PARTS.test(n.text);
  return /^[\w.]+$/.test(n.text) && FRAGMENT_NAME.test(n.text);
}

const isConcat = (n: SyntaxNode): boolean => n.type === 'binary_expression' || n.type === 'binary_operator';

/** The run-time values of an interpolated literal or a `+` concatenation; null for any other shape. */
function dynamicParts(n: SyntaxNode): SyntaxNode[] | null {
  if (isConcat(n)) {
    const parts: SyntaxNode[] = [];
    const stack = [n];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      if (isConcat(next)) {
        if (next.childForFieldName('operator')?.text !== '+') return next === n ? null : [...parts, next];
        stack.push(...named(next).reverse());
      } else if (!isPlainLiteral(next)) parts.push(...(holesOf(next) ?? [next]));
    }
    return parts;
  }
  return holesOf(n);
}

/** The substitutions of an interpolated literal, or null when there are none. */
function holesOf(n: SyntaxNode): SyntaxNode[] | null {
  const holes = named(n).filter((c) => c.type === 'template_substitution' || c.type === 'interpolation');
  return holes.length ? holes.flatMap((h) => named(h).slice(0, 1)) : null;
}

/** An opening quote right before the value, in the source: `'${x}'`, `"... = '" + x`. Only the text near it matters. */
const isQuoted = (text: string, at: number): boolean => /'%?(\$\{|\{|#\{|["`]\s{0,8}\+\s{0,8})?$/.test(text.slice(Math.max(0, at - 32), at));

// A query longer than this is not judged by its parts; it is reported for the model review.
const MAX_QUERY = 20_000;

const HOLE = String.raw`\s*(["\x60]\s*\+\s*)?(\$\{|\{|#\{)?$`;
const AFTER_COMPARISON = new RegExp(String.raw`([=<>~]|\b(like|ilike|values|between)|\b(in|values)\s*\()${HOLE}`, 'i');
const AFTER_CONDITION = new RegExp(String.raw`(\b(and|or|not|where)|(^|[^\w])\()${HOLE}`, 'i');
const COMPARED = /^\}?["`]?(\s*\+\s*["`])?\s*(=|<|>|!=|\bis\b|\bin\b|\blike\b|\bilike\b|\bbetween\b|\$\{)/i;

/**
 * A column, a sort order or a LIMIT, where SQL cannot take a bound parameter: not the right side of a
 * comparison or a list of values, and after AND or WHERE only when it is itself what gets compared.
 */
function isNamePosition(text: string, start: number, end: number): boolean {
  const before = text.slice(Math.max(0, start - 48), start);
  if (AFTER_COMPARISON.test(before)) return false;
  return !AFTER_CONDITION.test(before) || COMPARED.test(text.slice(end, end + 24));
}

/**
 * How dangerous the run-time parts of a query are:
 * - "none": every part is a piece of SQL built here, a constant, a number, or an allowlisted value;
 * - "unproven": the rest are column names or limits handed in by the caller, which this file cannot vouch for;
 * - "values": something else is spliced in, such as a value in quotes or anything from the request.
 */
export function spliceRisk(query: SyntaxNode): 'none' | 'unproven' | 'values' {
  if (query.endIndex - query.startIndex > MAX_QUERY) return 'values';
  const parts = dynamicParts(query);
  if (!parts || parts.length === 0) return 'values';
  const text = query.text;
  let risk: 'none' | 'unproven' = 'none';
  for (const p of parts) {
    const at = p.startIndex - query.startIndex;
    const origin = originOf(p);
    if (origin === 'safe') continue; // Safe even in quotes: it cannot hold a quote someone else chose.
    if (isQuoted(text, at)) return 'values';
    if (isFragment(p)) continue;
    if (origin !== 'parameter' || !isNamePosition(text, at, p.endIndex - query.startIndex)) return 'values';
    risk = 'unproven';
  }
  return risk;
}
