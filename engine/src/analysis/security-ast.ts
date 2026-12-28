import type { SyntaxNode } from './parser';

/**
 * Grammar-neutral views of call sites and string literals, for the security rules. Every grammar names
 * these nodes differently; the rules only need "which function, which arguments" and "is this string
 * built from something that is not a literal".
 */

const CALL_TYPES = new Set([
  'call_expression', 'call', 'method_invocation', 'member_call_expression', 'function_call_expression',
  'scoped_call_expression', 'new_expression', 'object_creation_expression', 'invocation_expression',
]);
const ARG_LIST_TYPES = new Set(['arguments', 'argument_list']);

/** String literals with nothing substituted into them. */
const LITERAL_TYPES = new Set([
  'string', 'template_string', 'interpreted_string_literal', 'raw_string_literal', 'string_literal',
  'encapsed_string', 'verbatim_string_literal', 'interpolated_string_expression', 'heredoc', 'nowdoc',
]);
/** Children of a string literal that are text, not substituted values. */
const STRING_PARTS = /^(string_start|string_end|string_content|string_fragment|escape_sequence|interpreted_string_literal_content|string_literal_content|raw_string_literal_content|interpolation_start|interpolation_quote|heredoc_start|heredoc_end|heredoc_body|nowdoc_body)$/;
const CONCAT_OPERATORS = new Set(['+', '.', '%']);
const FORMATTERS = /^(format|Sprintf|sprintf|vsprintf|Format|formatted)$/;

export interface CallSite {
  readonly node: SyntaxNode;
  /** Everything before the argument list, e.g. `db.query`, `os.system`, `new Function`. */
  readonly callee: string;
  /** The last name in the callee: `query`, `system`, `Function`. */
  readonly name: string;
  readonly args: readonly SyntaxNode[];
}

const named = (n: SyntaxNode): SyntaxNode[] => n.namedChildren.filter((c): c is SyntaxNode => c !== null && !c.type.includes('comment'));

/** PHP and C# wrap each argument in an `argument` node. */
const unwrap = (n: SyntaxNode): SyntaxNode => (n.type === 'argument' ? named(n)[0] ?? n : n);

/** A call site, or null for anything else (including JS tagged templates such as sql`…`, which bind values). */
export function callSite(n: SyntaxNode): CallSite | null {
  if (!CALL_TYPES.has(n.type)) return null;
  const list = n.childForFieldName('arguments') ?? named(n).find((c) => ARG_LIST_TYPES.has(c.type)) ?? null;
  if (!list || !ARG_LIST_TYPES.has(list.type)) return null;
  const callee = n.text.slice(0, list.startIndex - n.startIndex).trim();
  const name = /([A-Za-z_$][\w$]*)\s*$/.exec(callee)?.[1] ?? '';
  return { node: n, callee, name, args: named(list).map(unwrap) };
}

/** A string literal with nothing substituted into it. */
export function isPlainLiteral(n: SyntaxNode): boolean {
  return LITERAL_TYPES.has(n.type) && named(n).every((c) => STRING_PARTS.test(c.type));
}

const isStringLike = (n: SyntaxNode): boolean => LITERAL_TYPES.has(n.type) || n.type === 'binary_expression' || n.type === 'binary_operator';

/** The values a concatenation joins, left to right. No recursion: generated code chains thousands. */
function operands(n: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const stack = [n];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const joins = (next.type === 'binary_expression' || next.type === 'binary_operator') && CONCAT_OPERATORS.has(next.childForFieldName('operator')?.text ?? '');
    if (joins) stack.push(...named(next).reverse());
    else out.push(next);
  }
  return out;
}

/**
 * A string assembled at runtime from values that are not literals: an interpolated literal
 * (`${x}`, f"{x}", "#{x}", "$x", $"{x}"), concatenation with a literal ("a" + x, "a" . $x, "a %s" % x),
 * or a format call on a literal (fmt.Sprintf, String.format, "…".format).
 */
export function isBuiltString(n: SyntaxNode): boolean {
  if (LITERAL_TYPES.has(n.type)) return !isPlainLiteral(n);
  if (n.type === 'binary_expression' || n.type === 'binary_operator') {
    const parts = operands(n);
    if (parts.length < 2) return false;
    return parts.some(isStringLike) && parts.some((p) => !isPlainLiteral(p));
  }
  const call = callSite(n);
  if (!call || !FORMATTERS.test(call.name)) return false;
  const receiver = n.childForFieldName('function')?.childForFieldName('object');
  const template = call.args[0] && isPlainLiteral(call.args[0]) ? call.args[0] : receiver && LITERAL_TYPES.has(receiver.type) ? receiver : null;
  return template !== null && (call.args.length > (template === call.args[0] ? 1 : 0));
}
