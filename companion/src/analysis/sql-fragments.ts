import type { SyntaxNode } from './parser';
import { callSite, isPlainLiteral } from './security-ast';

/**
 * Query builders interpolate pieces of SQL they built elsewhere (`${filterQuery}`, placeholders($n)) and
 * bind the values separately. Such a piece is "built in one place and run in another", which the SQL rule
 * leaves to the model review. A value inside quotes is never a piece of SQL.
 */
const FRAGMENT_NAME = /(query|clause|sql|placeholders?|filters?|where|joins?|conditions?)$/i;
const CONSTANT = /^[A-Z][A-Z0-9_]*(\.\w+)*$/;
const FROM_REQUEST = /\b(req|request|params|searchParams)\b/;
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

export function onlySqlFragments(query: SyntaxNode): boolean {
  if (query.endIndex - query.startIndex > MAX_QUERY) return false;
  const parts = dynamicParts(query);
  const text = query.text;
  return parts !== null && parts.length > 0 && parts.every((p) => isFragment(p) && !isQuoted(text, p.startIndex - query.startIndex));
}
