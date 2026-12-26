import { lineOf, unquote, walk, type SyntaxNode } from './parser';
import { args, isPath, joinPath, type ExtractedRoute, type Mount, trimTrailingSlashes } from './route-helpers';

const GO_VERBS: Readonly<Record<string, string>> = { HandleFunc: 'ANY', Handle: 'ANY', GET: 'GET', POST: 'POST', PUT: 'PUT', PATCH: 'PATCH', DELETE: 'DELETE' };

/** What a router expression stands for: the prefix built by `.Group()` calls, on top of which router. */
interface Router { readonly prefix: string; readonly from: string }

const fieldOf = (call: SyntaxNode): string | undefined => call.childForFieldName('function')?.childForFieldName('field')?.text;

/** The function around a node; routers it receives as parameters belong to it. */
function enclosing(n: SyntaxNode): SyntaxNode | null {
  let p = n.parent;
  while (p && p.type !== 'function_declaration' && p.type !== 'method_declaration') p = p.parent;
  return p;
}

const paramNames = (fn: SyntaxNode | null): string[] =>
  args(fn?.childForFieldName('parameters') ?? null).flatMap((p) => args(p).filter((c) => c.type === 'identifier').map((c) => c.text));

function routerOf(expr: SyntaxNode | null | undefined, fn: SyntaxNode | null, depth = 0): Router {
  const none = { prefix: '', from: '' };
  if (!expr || depth > 6) return none;
  if (expr.type === 'call_expression' && fieldOf(expr) === 'Group') {
    const parent = routerOf(expr.childForFieldName('function')?.childForFieldName('operand'), fn, depth + 1);
    const sub = unquote(args(expr.childForFieldName('arguments'))[0]?.text ?? '');
    return { prefix: isPath(sub) ? joinPath(parent.prefix, sub) : parent.prefix, from: parent.from };
  }
  if (expr.type !== 'identifier') return none;
  if (paramNames(fn).includes(expr.text)) return { prefix: '', from: fn?.childForFieldName('name')?.text ?? '' };
  const value = declaredValue(fn, expr.text);
  return value ? routerOf(value, fn, depth + 1) : none;
}

/** The expression a local variable was declared with: `v1 := r.Group("/api")`. */
function declaredValue(fn: SyntaxNode | null, name: string): SyntaxNode | null {
  let value: SyntaxNode | null = null;
  if (fn) {
    walk(fn, (n) => {
      if (!value && n.type === 'short_var_declaration' && n.childForFieldName('left')?.text === name) value = args(n.childForFieldName('right'))[0] ?? null;
    });
  }
  return value;
}

/** gorilla/mux: r.HandleFunc("/x", h).Methods("GET", "POST"). */
function chainedMethods(call: SyntaxNode): string | undefined {
  const sel = call.parent;
  if (sel?.type !== 'selector_expression' || sel.childForFieldName('field')?.text !== 'Methods') return undefined;
  const methods = args(sel.parent?.childForFieldName('arguments') ?? null).map((a) => unquote(a.text).toUpperCase()).filter(Boolean);
  return methods.length ? methods.join('|') : undefined;
}

export function goRoute(n: SyntaxNode, file: string): ExtractedRoute | null {
  if (n.type !== 'call_expression') return null;
  const verb = n.childForFieldName('function')?.type === 'selector_expression' ? fieldOf(n) : undefined;
  const method = verb ? GO_VERBS[verb] : undefined;
  const list = args(n.childForFieldName('arguments'));
  const first = list[0]?.type === 'interpreted_string_literal' || list[0]?.type === 'raw_string_literal' ? unquote(list[0].text) : undefined;
  if (!method || first === undefined) return null;
  const router = routerOf(n.childForFieldName('function')?.childForFieldName('operand'), enclosing(n));
  // "" is the group itself; on a router with no group it is not a path.
  if (!isPath(first) && !(first === '' && (router.prefix || router.from) && list.length > 1)) return null;
  const handler = list[1]?.type === 'identifier' ? list[1].text : list[1]?.childForFieldName('field')?.text;
  const path = router.prefix || router.from ? trimTrailingSlashes(joinPath(router.prefix, first), 1) : first;
  return { method: method === 'ANY' ? chainedMethods(n) ?? method : method, path, framework: 'go', file, line: lineOf(n), ...(router.from ? { scope: router.from } : {}), ...(handler ? { handler } : {}) };
}

/** `users.Register(v1.Group("/users"))`: Register's routes are served under /users of v1. */
export function goMounts(root: SyntaxNode): Mount[] {
  const mounts: Mount[] = [];
  walk(root, (n) => {
    if (n.type !== 'call_expression' || fieldOf(n) === 'Group') return;
    const fn = n.childForFieldName('function');
    const name = fn?.type === 'identifier' ? fn.text : fieldOf(n);
    for (const arg of args(n.childForFieldName('arguments'))) {
      const router = routerOf(arg, enclosing(n));
      if (name && (router.prefix || router.from)) mounts.push({ scope: name, from: router.from, prefix: router.prefix });
    }
  });
  return mounts;
}
