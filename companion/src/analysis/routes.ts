import { familyOf, lineOf, unquote, walk, type Lang, type SyntaxNode } from './parser';
import { callsIn } from './symbols';
import { args, firstString, isPath, withSlash, type ExtractedRoute, type Mount } from './route-helpers';
import { expressMounts, expressRoute, nextRoutes } from './routes-js';
import { pythonPrefixes, pythonRoutes } from './routes-python';
import { goMounts, goRoute } from './routes-go';
import { railsRoutes } from './routes-rails';

export type { ExtractedRoute, Mount } from './route-helpers';

const JAVA_MAPPINGS: Readonly<Record<string, string>> = { GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT', PatchMapping: 'PATCH', DeleteMapping: 'DELETE', RequestMapping: 'ANY' };
const CS_ATTRS: Readonly<Record<string, string>> = { HttpGet: 'GET', HttpPost: 'POST', HttpPut: 'PUT', HttpPatch: 'PATCH', HttpDelete: 'DELETE' };
const CS_MAPS: Readonly<Record<string, string>> = { MapGet: 'GET', MapPost: 'POST', MapPut: 'PUT', MapPatch: 'PATCH', MapDelete: 'DELETE', MapMethods: 'ANY' };
const PHP_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'any', 'match']);
const RUST_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete']);

/** `@GetMapping`, `@GetMapping("/a")`, `value = "/a"`, and `{ "/a", "/b" }`. */
function javaPaths(annotation: SyntaxNode): string[] {
  const first = args(annotation.childForFieldName('arguments')).find((x) => /^["{]/.test(x.text) || /^(value|path)\s*=/.test(x.text));
  const raw = first?.text.replace(/^(value|path)\s*=\s*/, '') ?? '""';
  return raw.startsWith('{') ? [...raw.matchAll(/"[^"]*"/g)].map((m) => unquote(m[0])) : [unquote(raw)];
}

function javaRoutes(n: SyntaxNode, file: string, prefix: string): ExtractedRoute[] {
  if (n.type !== 'method_declaration') return [];
  const modifiers = n.namedChildren.find((c) => c?.type === 'modifiers');
  for (const a of modifiers?.namedChildren ?? []) {
    const name = a?.childForFieldName('name')?.text;
    const method = name ? JAVA_MAPPINGS[name] : undefined;
    if (!a || !method) continue;
    const handler = n.childForFieldName('name')?.text;
    return javaPaths(a).map((sub) => ({ method, path: withSlash(`${prefix}${sub}` || '/'), framework: 'spring', file, line: lineOf(n), ...(handler ? { handler } : {}) }));
  }
  return [];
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

type Walker = (n: SyntaxNode) => readonly (ExtractedRoute | null)[];

/** The per-node extractor for one language; file-level context (prefixes) is read once. */
function walkerFor(root: SyntaxNode, file: string, lang: Lang): Walker {
  const family = familyOf(lang);
  if (family === 'js') return (n) => [expressRoute(n, file, lang)];
  if (family === 'go') return (n) => [goRoute(n, file)];
  if (family === 'c-sharp') return (n) => [csharpAttributeRoute(n, file) ?? csharpMinimalRoute(n, file, lang)];
  if (family === 'php') return (n) => [phpRoute(n, file, lang)];
  if (family === 'rust') return (n) => [rustRoute(n, file)];
  if (family === 'java') {
    const prefix = javaPrefix(root);
    return (n) => javaRoutes(n, file, prefix);
  }
  if (family === 'python') {
    const prefixes = pythonPrefixes(root);
    return (n) => pythonRoutes(n, file, prefixes);
  }
  return () => [];
}

export function routesIn(root: SyntaxNode, file: string, lang: Lang): ExtractedRoute[] {
  const family = familyOf(lang);
  if (family === 'ruby') return railsRoutes(root, file);
  const routes: ExtractedRoute[] = family === 'js' ? nextRoutes(root, file, lang) : [];
  const walker = walkerFor(root, file, lang);
  walk(root, (n) => {
    for (const route of walker(n)) if (route) routes.push(route);
  });
  return routes;
}

/** Routers this file serves under a prefix, for routes declared somewhere else. */
export function mountsIn(root: SyntaxNode, file: string, lang: Lang): Mount[] {
  const family = familyOf(lang);
  return family === 'js' ? expressMounts(root, file) : family === 'go' ? goMounts(root) : [];
}
