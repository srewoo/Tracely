import { familyOf, lineOf, unquote, walk, type Lang, type SyntaxNode } from './parser';
import { callsIn } from './symbols';
import { CLIENT_OBJECTS } from './client-calls';

export interface ExtractedRoute {
  readonly method: string;
  readonly path: string;
  readonly framework: string;
  readonly file: string;
  readonly line: number;
  readonly handler?: string;
  /** Calls made by an inline handler, when the handler isn't a named function. */
  readonly inlineCalls?: readonly string[];
}

const JS_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all']);
const GO_VERBS: Readonly<Record<string, string>> = { HandleFunc: 'ANY', Handle: 'ANY', GET: 'GET', POST: 'POST', PUT: 'PUT', PATCH: 'PATCH', DELETE: 'DELETE' };
const PY_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'route', 'api_route']);
const JAVA_MAPPINGS: Readonly<Record<string, string>> = { GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT', PatchMapping: 'PATCH', DeleteMapping: 'DELETE', RequestMapping: 'ANY' };
const RUBY_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete']);
const CS_ATTRS: Readonly<Record<string, string>> = { HttpGet: 'GET', HttpPost: 'POST', HttpPut: 'PUT', HttpPatch: 'PATCH', HttpDelete: 'DELETE' };
const CS_MAPS: Readonly<Record<string, string>> = { MapGet: 'GET', MapPost: 'POST', MapPut: 'PUT', MapPatch: 'PATCH', MapDelete: 'DELETE', MapMethods: 'ANY' };
const PHP_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'any', 'match']);
const RUST_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete']);

const isPath = (s: string | undefined): s is string => typeof s === 'string' && s.startsWith('/');
const args = (n: SyntaxNode | null): SyntaxNode[] => n?.namedChildren.filter((c): c is SyntaxNode => c !== null) ?? [];
const withSlash = (p: string): string => (p.startsWith('/') ? p : `/${p}`);

/** Text of the first string literal inside a node (C#, PHP, and Rust wrap it in *_content nodes). */
function firstString(node: SyntaxNode | null | undefined): string | undefined {
  let found: string | undefined;
  if (node) walk(node, (n) => { if (found === undefined && /^string(_literal)?_content$/.test(n.type)) found = n.text; });
  return found;
}

function jsRoute(n: SyntaxNode, file: string, lang: Lang): ExtractedRoute | null {
  if (n.type !== 'call_expression') return null;
  const fn = n.childForFieldName('function');
  const verb = fn?.type === 'member_expression' ? fn.childForFieldName('property')?.text : undefined;
  if (!verb || !JS_VERBS.has(verb)) return null;
  // axios.get('/api/x') and this.http.get('/api/x') request a route; they don't declare one.
  const object = fn?.childForFieldName('object');
  const objectName = object?.type === 'member_expression' ? object.childForFieldName('property')?.text : object?.text;
  if (objectName && CLIENT_OBJECTS.test(objectName)) return null;
  const list = args(n.childForFieldName('arguments'));
  const path = list[0] && /string|template_string/.test(list[0].type) ? unquote(list[0].text) : undefined;
  if (!isPath(path)) return null;
  const handler = list[list.length - 1];
  const base = { method: verb === 'all' ? 'ANY' : verb.toUpperCase(), path, framework: 'express', file, line: lineOf(n) };
  if (handler?.type === 'identifier') return { ...base, handler: handler.text };
  if (handler && /function|arrow_function/.test(handler.type)) return { ...base, inlineCalls: callsIn(handler, lang) };
  return base;
}

function pythonRoute(n: SyntaxNode, file: string): ExtractedRoute | null {
  if (n.type !== 'decorated_definition') return null;
  const def = n.childForFieldName('definition');
  for (const dec of n.namedChildren) {
    const call = dec?.type === 'decorator' ? dec.namedChildren[0] : null;
    if (call?.type !== 'call') continue;
    const verb = call.childForFieldName('function')?.childForFieldName('attribute')?.text;
    const path = unquote(args(call.childForFieldName('arguments'))[0]?.text ?? '');
    if (verb && PY_VERBS.has(verb) && isPath(path)) {
      // Flask and FastAPI: @app.route('/x', methods=['POST']).
      const listed = args(call.childForFieldName('arguments'))
        .find((a) => a.type === 'keyword_argument' && a.childForFieldName('name')?.text === 'methods')?.childForFieldName('value');
      const methods = args(listed ?? null).map((m) => unquote(m.text).toUpperCase()).filter(Boolean);
      const method = verb !== 'route' && verb !== 'api_route' ? verb.toUpperCase() : methods.length ? methods.join('|') : 'ANY';
      const handler = def?.childForFieldName('name')?.text;
      return { method, path, framework: 'python', file, line: lineOf(n), ...(handler ? { handler } : {}) };
    }
  }
  return null;
}

function javaRoute(n: SyntaxNode, file: string, prefix: string): ExtractedRoute | null {
  if (n.type !== 'method_declaration') return null;
  const modifiers = n.namedChildren.find((c) => c?.type === 'modifiers');
  for (const a of modifiers?.namedChildren ?? []) {
    const name = a?.childForFieldName('name')?.text;
    const method = name ? JAVA_MAPPINGS[name] : undefined;
    if (!a || !method) continue;
    const raw = args(a.childForFieldName('arguments')).map((x) => x.text).find((t) => /^"/.test(t) || /value\s*=/.test(t)) ?? '""';
    const path = `${prefix}${unquote(raw.replace(/^value\s*=\s*/, ''))}` || '/';
    const handler = n.childForFieldName('name')?.text;
    return { method, path: path.startsWith('/') ? path : `/${path}`, framework: 'spring', file, line: lineOf(n), ...(handler ? { handler } : {}) };
  }
  return null;
}

/** gorilla/mux: r.HandleFunc("/x", h).Methods("GET", "POST"). */
function chainedGoMethods(call: SyntaxNode): string | undefined {
  const sel = call.parent;
  if (sel?.type !== 'selector_expression' || sel.childForFieldName('field')?.text !== 'Methods') return undefined;
  const methods = args(sel.parent?.childForFieldName('arguments') ?? null).map((a) => unquote(a.text).toUpperCase()).filter(Boolean);
  return methods.length ? methods.join('|') : undefined;
}

function goRoute(n: SyntaxNode, file: string): ExtractedRoute | null {
  if (n.type !== 'call_expression') return null;
  const fn = n.childForFieldName('function');
  const verb = fn?.type === 'selector_expression' ? fn.childForFieldName('field')?.text : undefined;
  const method = verb ? GO_VERBS[verb] : undefined;
  const list = args(n.childForFieldName('arguments'));
  const path = unquote(list[0]?.text ?? '');
  if (!method || !isPath(path)) return null;
  const handler = list[1]?.type === 'identifier' ? list[1].text : list[1]?.childForFieldName('field')?.text;
  return { method: method === 'ANY' ? chainedGoMethods(n) ?? method : method, path, framework: 'go', file, line: lineOf(n), ...(handler ? { handler } : {}) };
}

function rubyRoute(n: SyntaxNode, file: string): ExtractedRoute | null {
  if (n.type !== 'call' || !/(^|\/)config\/routes\.rb$/.test(file)) return null;
  const verb = n.childForFieldName('method')?.text;
  if (!verb || !RUBY_VERBS.has(verb)) return null;
  const list = args(n.childForFieldName('arguments'));
  const path = unquote(list[0]?.text ?? '');
  if (!path) return null;
  const to = list.find((a) => a.type === 'pair' && /^to\b/.test(a.text))?.text.match(/#(\w+)/)?.[1];
  return { method: verb.toUpperCase(), path: path.startsWith('/') ? path : `/${path}`, framework: 'rails', file, line: lineOf(n), ...(to ? { handler: to } : {}) };
}

const csAttributes = (n: SyntaxNode): SyntaxNode[] =>
  n.namedChildren.filter((c): c is SyntaxNode => c?.type === 'attribute_list').flatMap((l) => args(l).filter((a) => a.type === 'attribute'));

/** ASP.NET: [Route] on the controller plus [HttpGet("x")] or [Route("x")] on the action. */
function csharpAttributeRoute(n: SyntaxNode, file: string): ExtractedRoute | null {
  if (n.type !== 'method_declaration') return null;
  const attrs = csAttributes(n);
  const verb = attrs.find((a) => CS_ATTRS[a.childForFieldName('name')?.text ?? '']);
  if (!verb) return null;
  let cls = n.parent;
  while (cls && cls.type !== 'class_declaration') cls = cls.parent;
  const className = cls?.childForFieldName('name')?.text ?? '';
  const prefix = (cls ? firstString(csAttributes(cls).find((a) => a.childForFieldName('name')?.text === 'Route')) : undefined) ?? '';
  const sub = firstString(verb) ?? firstString(attrs.find((a) => a.childForFieldName('name')?.text === 'Route')) ?? '';
  const joined = sub.startsWith('/') || sub.startsWith('~/') ? sub.replace(/^~/, '') : [prefix, sub].filter(Boolean).join('/');
  const path = withSlash(joined.replace(/\[controller\]/gi, className.replace(/Controller$/, '').toLowerCase()));
  const handler = n.childForFieldName('name')?.text;
  return { method: CS_ATTRS[verb.childForFieldName('name')?.text ?? ''] ?? 'ANY', path, framework: 'aspnet', file, line: lineOf(n), ...(handler ? { handler } : {}) };
}

/** ASP.NET minimal APIs: app.MapGet("/x", Handler) or app.MapPost("/x", () => ...). */
function csharpMinimalRoute(n: SyntaxNode, file: string, lang: Lang): ExtractedRoute | null {
  if (n.type !== 'invocation_expression') return null;
  const fn = n.childForFieldName('function');
  const method = fn?.type === 'member_access_expression' ? CS_MAPS[fn.childForFieldName('name')?.text ?? ''] : undefined;
  const list = args(n.childForFieldName('arguments')).map((a) => a.namedChildren[0] ?? a);
  const path = list[0]?.type === 'string_literal' ? firstString(list[0]) : undefined;
  if (!method || !isPath(path)) return null;
  const handler = list[list.length - 1];
  const base = { method, path, framework: 'aspnet', file, line: lineOf(n) };
  if (handler?.type === 'identifier') return { ...base, handler: handler.text };
  if (handler?.type === 'member_access_expression') return { ...base, handler: handler.childForFieldName('name')?.text ?? '' };
  return handler?.type === 'lambda_expression' ? { ...base, inlineCalls: callsIn(handler, lang) } : base;
}

/** Laravel: Route::post('/x', [Ctrl::class, 'method']), 'Ctrl@method', or a closure. */
function phpRoute(n: SyntaxNode, file: string, lang: Lang): ExtractedRoute | null {
  if (n.type !== 'scoped_call_expression' || n.childForFieldName('scope')?.text !== 'Route') return null;
  const verb = n.childForFieldName('name')?.text ?? '';
  const list = args(n.childForFieldName('arguments')).map((a) => a.namedChildren[0] ?? a);
  const pathArg = verb === 'match' ? list[1] : list[0];
  const path = pathArg?.type === 'string' || pathArg?.type === 'encapsed_string' ? firstString(pathArg) ?? '' : undefined;
  if (!PHP_VERBS.has(verb) || path === undefined) return null;
  const target = list[list.length - 1];
  const base = { method: verb === 'any' || verb === 'match' ? 'ANY' : verb.toUpperCase(), path: withSlash(path), framework: 'laravel', file, line: lineOf(n) };
  if (target?.type === 'array_creation_expression') {
    const handler = firstString(args(target)[1]);
    return handler ? { ...base, handler } : base;
  }
  if (target !== pathArg && /string/.test(target?.type ?? '')) {
    const handler = firstString(target)?.split('@')[1];
    return handler ? { ...base, handler } : base;
  }
  return target && /function|arrow_function/.test(target.type) ? { ...base, inlineCalls: callsIn(target, lang) } : base;
}

/** Actix and Rocket: #[post("/x")] on the next function. Axum: .route("/x", post(handler)). */
function rustRoute(n: SyntaxNode, file: string): ExtractedRoute | null {
  if (n.type === 'attribute_item') {
    const attr = n.namedChildren[0];
    const verb = attr?.namedChildren[0]?.text ?? '';
    const path = firstString(attr?.childForFieldName('arguments'));
    if (!RUST_VERBS.has(verb) || !isPath(path)) return null;
    let next = n.nextNamedSibling;
    while (next?.type === 'attribute_item') next = next.nextNamedSibling;
    const handler = next?.type === 'function_item' ? next.childForFieldName('name')?.text : undefined;
    return { method: verb.toUpperCase(), path, framework: 'rust', file, line: lineOf(n), ...(handler ? { handler } : {}) };
  }
  if (n.type !== 'call_expression' || n.childForFieldName('function')?.childForFieldName('field')?.text !== 'route') return null;
  const list = args(n.childForFieldName('arguments'));
  const path = list[0]?.type === 'string_literal' ? firstString(list[0]) : undefined;
  if (!isPath(path)) return null;
  const verb = list[1]?.type === 'call_expression' ? list[1].childForFieldName('function')?.text ?? '' : '';
  const target = args(list[1]?.childForFieldName('arguments') ?? null)[0];
  const handler = target?.type === 'identifier' ? target.text : target?.childForFieldName('name')?.text;
  return { method: RUST_VERBS.has(verb) ? verb.toUpperCase() : 'ANY', path, framework: 'rust', file, line: lineOf(n), ...(handler ? { handler } : {}) };
}

function javaPrefix(root: SyntaxNode): string {
  let prefix = '';
  walk(root, (n) => {
    if (prefix || n.type !== 'class_declaration') return;
    const mapping = n.namedChildren.find((c) => c?.type === 'modifiers')?.namedChildren.find((a) => a?.childForFieldName('name')?.text === 'RequestMapping');
    const raw = args(mapping?.childForFieldName('arguments') ?? null)[0]?.text;
    if (raw) prefix = unquote(raw.replace(/^value\s*=\s*/, '')).replace(/\/$/, '');
  });
  return prefix;
}

/** Next.js file-system routes: pages/api/** and app/**\/route.ts. */
function nextRoute(file: string): ExtractedRoute | null {
  const pages = /(?:^|\/)pages\/(api\/.+?)(?:\/index)?\.(?:t|j)sx?$/.exec(file);
  const app = /(?:^|\/)app\/(.+)\/route\.(?:t|j)s$/.exec(file);
  const path = pages?.[1] ?? app?.[1];
  return path ? { method: 'ANY', path: `/${path.replace(/\[(\w+)\]/g, ':$1')}`, framework: 'next', file, line: 1 } : null;
}

export function routesIn(root: SyntaxNode, file: string, lang: Lang): ExtractedRoute[] {
  const family = familyOf(lang);
  const routes: ExtractedRoute[] = [];
  const next = family === 'js' ? nextRoute(file) : null;
  if (next) routes.push(next);
  const prefix = family === 'java' ? javaPrefix(root) : '';
  walk(root, (n) => {
    const route = family === 'js' ? jsRoute(n, file, lang)
      : family === 'python' ? pythonRoute(n, file)
      : family === 'java' ? javaRoute(n, file, prefix)
      : family === 'go' ? goRoute(n, file)
      : family === 'ruby' ? rubyRoute(n, file)
      : family === 'c-sharp' ? csharpAttributeRoute(n, file) ?? csharpMinimalRoute(n, file, lang)
      : family === 'php' ? phpRoute(n, file, lang)
      : family === 'rust' ? rustRoute(n, file)
      : null;
    if (route) routes.push(route);
  });
  return routes;
}
