import type { SyntaxNode } from './parser';
import { callSite, isPlainLiteral } from './security-ast';

/**
 * Where a value spliced into SQL comes from, judged inside one function:
 * - "safe": it can only be a literal, an entry of a fixed table, a number, or a value checked against an allowlist;
 * - "parameter": it arrives from the function's caller, so this file cannot show whether it was checked;
 * - "request": it visibly comes from a request;
 * - "unknown": anything else.
 */
export type Origin = 'safe' | 'parameter' | 'request' | 'unknown';

export const FROM_REQUEST = /\b(req|request|params|searchParams)\b|\b(ctx|context|event)\.(query|params|body|request|queryStringParameters)\b/;
export const CONSTANT = /^[A-Z][A-Z0-9_]*(\.\w+)*$/;
const CONSTANT_TABLE = /^[A-Z][A-Z0-9_]*$/;
const NUMERIC_CALL = /^(Number|parseInt|parseFloat|BigInt|Number\.(parseInt|parseFloat)|Math\.\w+|int|float|len|intval|floatval|strconv\.(Itoa|FormatInt|FormatUint)|Integer\.parseInt|Long\.parseLong)$/;
/** Types a compiler enforces. TypeScript's `number` is not one: nothing checks it at run time. */
const NUMERIC_TYPE = /^(u?int(8|16|32|64)?|long|short|float(32|64)?|double|Integer|Long)$/;
const FUNCTION = /^(function_declaration|function_expression|arrow_function|method_definition|method_declaration|function_definition|func_literal|generator_function_declaration|constructor_declaration)$/;
const DEFINITION = /^(variable_declarator|assignment_expression|augmented_assignment_expression|assignment|augmented_assignment|short_var_declaration|assignment_statement|var_spec|const_spec)$/;
const PARAMETERS = /^(formal_parameters|parameters|parameter_list)$/;
const LEAVES = /^(throw_statement|return_statement|raise_statement|continue_statement)$/;
const WRAPPERS = new Set(['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression', 'await_expression', 'expression_list']);
const MAX_DEPTH = 6;
const RANK: Record<Origin, number> = { safe: 0, parameter: 1, unknown: 2, request: 3 };

const named = (n: SyntaxNode): SyntaxNode[] => n.namedChildren.filter((c): c is SyntaxNode => c !== null && !c.type.includes('comment'));
const worst = (all: readonly Origin[]): Origin => all.reduce<Origin>((a, b) => (RANK[b] > RANK[a] ? b : a), 'safe');
const mentions = (n: SyntaxNode | null, name: string): boolean => n !== null && new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(n.text);

function enclosing(n: SyntaxNode): SyntaxNode {
  let at = n;
  while (at.parent) {
    at = at.parent;
    if (FUNCTION.test(at.type)) return at;
  }
  return at;
}

/** `ALLOWED.has(x)`, `ALLOWED.includes(x)` or `x in ALLOWED`, where ALLOWED is a constant; "!" or "not in" flips it. */
function allowlistTest(condition: string, name: string): 'in' | 'out' | null {
  const text = condition.replace(/^\(([\s\S]*)\)$/, '$1').trim();
  const js = /^(!?)([A-Z][A-Z0-9_]*)\.(?:has|includes)\(\s*([\w$]+)\s*\)$/.exec(text);
  if (js) return js[3] === name ? (js[1] ? 'out' : 'in') : null;
  const py = /^([\w$]+)\s+(not\s+)?in\s+[A-Z][A-Z0-9_]*$/.exec(text);
  return py && py[1] === name ? (py[2] ? 'out' : 'in') : null;
}

/** The value sits inside `if (ALLOWED.has(x)) {…}`, or after `if (!ALLOWED.has(x)) throw/return`. */
function guarded(at: SyntaxNode, name: string): boolean {
  for (let node = at; node.parent && !FUNCTION.test(node.type); node = node.parent) {
    const parent = node.parent;
    if (parent.type === 'if_statement' && parent.childForFieldName('consequence')?.id === node.id && allowlistTest(parent.childForFieldName('condition')?.text ?? '', name) === 'in') return true;
    for (let before = node.previousNamedSibling; before; before = before.previousNamedSibling) {
      if (DEFINITION.test(before.type) || before.type === 'expression_statement') {
        const target = before.type === 'expression_statement' ? named(before)[0] : before;
        // Assigned again after the check: the check says nothing about the new value.
        if (target && DEFINITION.test(target.type) && mentions(target.childForFieldName('left') ?? target.childForFieldName('name'), name)) break;
      }
      if (before.type !== 'if_statement' || allowlistTest(before.childForFieldName('condition')?.text ?? '', name) !== 'out') continue;
      const body = before.childForFieldName('consequence');
      const last = body && (LEAVES.test(body.type) ? body : named(body).at(-1));
      if (last && LEAVES.test(last.type)) return true;
    }
  }
  return false;
}

/** Every place `name` gets a value in `scope`: definitions, assignments, and parameters. */
function sourcesOf(scope: SyntaxNode, name: string, depth: number): Origin[] {
  const found: Origin[] = [];
  const stack = [scope];
  for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
    stack.push(...named(n));
    if (PARAMETERS.test(n.type)) {
      for (const p of named(n)) {
        if (!mentions(p.childForFieldName('pattern') ?? p.childForFieldName('name') ?? p, name)) continue;
        const type = p.childForFieldName('type')?.text ?? '';
        found.push(NUMERIC_TYPE.test(type) ? 'safe' : 'parameter');
      }
    } else if (n.type === 'arrow_function' && n.childForFieldName('parameter')?.text === name) {
      found.push('parameter');
    } else if (DEFINITION.test(n.type)) {
      const target = n.childForFieldName('name') ?? n.childForFieldName('left');
      const value = n.childForFieldName('value') ?? n.childForFieldName('right');
      if (!mentions(target, name)) continue;
      if (!value) { if (n.type !== 'variable_declarator') found.push('unknown'); continue; }
      // Unpacked from something else (const { limit } = options): only as good as what it came from.
      if (target?.text === name) found.push(originOf(value, depth + 1));
      else found.push(FROM_REQUEST.test(value.text) ? 'request' : unpacked(value, depth));
    }
  }
  return found;
}

const unpacked = (value: SyntaxNode, depth: number): Origin => {
  const origin = originOf(value, depth + 1);
  return origin === 'safe' ? 'unknown' : origin;
};

const originOfFirst = (n: SyntaxNode, depth: number): Origin => {
  const inner = named(n)[0];
  return inner ? originOf(inner, depth + 1) : 'unknown';
};

export function originOf(n: SyntaxNode, depth = 0): Origin {
  if (FROM_REQUEST.test(n.text) && !callSiteIsNumeric(n)) return 'request';
  if (depth > MAX_DEPTH) return 'unknown';
  if (isPlainLiteral(n) || CONSTANT.test(n.text) || /^-?\d+(\.\d+)?$/.test(n.text)) return 'safe';
  if (WRAPPERS.has(n.type)) return originOfFirst(n, depth);
  if (n.type === 'ternary_expression') return worst(named(n).slice(1).map((c) => originOf(c, depth + 1)));
  if (n.type === 'binary_expression' && /^(\|\||\?\?)$/.test(n.childForFieldName('operator')?.text ?? '')) return worst(named(n).map((c) => originOf(c, depth + 1)));
  // Unary plus and arithmetic give numbers in every language these node types belong to. "+" may join text.
  if (n.type === 'unary_expression' && /^[+-]/.test(n.text)) return 'safe';
  if (n.type === 'binary_expression' && /^[*/-]$/.test(n.childForFieldName('operator')?.text ?? '')) return 'safe';
  if (n.type === 'template_string') return worst(named(n).filter((c) => c.type === 'template_substitution').map((c) => originOfFirst(c, depth)));
  // FIXED_TABLE[anything] is one of the table's own entries, whatever the key.
  if (n.type === 'subscript_expression' || n.type === 'subscript') return CONSTANT_TABLE.test((n.childForFieldName('object') ?? n.childForFieldName('value'))?.text ?? '') ? 'safe' : 'unknown';
  if (callSiteIsNumeric(n)) return 'safe';
  // A named helper given nothing but constants (toList(ALLOWED_DOMAINS)) has nothing of the caller's to splice in.
  const call = callSite(n);
  if (call) {
    if (!/^[A-Za-z_]\w*$/.test(call.callee) || call.args.length === 0) return 'unknown';
    if (call.args.every((a) => isPlainLiteral(a) || CONSTANT.test(a.text))) return 'safe';
    // Whatever the helper does with the caller's value, it is still the caller's value.
    const args = worst(call.args.map((a) => originOf(a, depth + 1)));
    return args === 'safe' ? 'parameter' : args;
  }
  if (!/^\$?[A-Za-z_$][\w$]*$/.test(n.text)) return 'unknown';
  if (guarded(n, n.text)) return 'safe';
  const sources = sourcesOf(enclosing(n), n.text, depth);
  return sources.length ? worst(sources) : 'unknown';
}

function callSiteIsNumeric(n: SyntaxNode): boolean {
  const call = callSite(n);
  return call !== null && NUMERIC_CALL.test(call.callee);
}
