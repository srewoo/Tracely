import { dirname, join, normalize } from '../platform/path';
import { lineOf, unquote, walk, type Lang, type SyntaxNode } from './parser';
import { callsIn } from './symbols';
import { CLIENT_OBJECTS } from './client-calls';
import { args, isPath, type ExtractedRoute, type Mount } from './route-helpers';

const JS_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all']);
const NEXT_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

const literal = (n: SyntaxNode | undefined): string | undefined => (n && /string|template_string/.test(n.type) ? unquote(n.text) : undefined);
const callProperty = (n: SyntaxNode): SyntaxNode | null => {
  const fn = n.childForFieldName('function');
  return fn?.type === 'member_expression' ? fn.childForFieldName('property') : null;
};

/** `router.route('/x').get(a).post(b)`: the path given to the `.route()` the chain hangs off. */
function chainPath(object: SyntaxNode | null | undefined): string | undefined {
  for (let n = object; n?.type === 'call_expression'; n = n.childForFieldName('function')?.childForFieldName('object')) {
    if (callProperty(n)?.text === 'route') return literal(args(n.childForFieldName('arguments'))[0]);
  }
  return undefined;
}

export function expressRoute(n: SyntaxNode, file: string, lang: Lang): ExtractedRoute | null {
  if (n.type !== 'call_expression') return null;
  const property = callProperty(n);
  const verb = property?.text;
  if (!property || !verb || !JS_VERBS.has(verb)) return null;
  // axios.get('/api/x') and this.http.get('/api/x') request a route; they don't declare one.
  const object = n.childForFieldName('function')?.childForFieldName('object');
  const objectName = object?.type === 'member_expression' ? object.childForFieldName('property')?.text : object?.text;
  if (objectName && CLIENT_OBJECTS.test(objectName)) return null;
  const list = args(n.childForFieldName('arguments'));
  const chained = chainPath(object);
  const path = chained ?? literal(list[0]);
  // A catch-all ("*") is a route too.
  if (!isPath(path) && path !== '*') return null;
  const handler = list[list.length - 1];
  const base = { method: verb === 'all' ? 'ANY' : verb.toUpperCase(), path, framework: 'express', file, line: lineOf(property), scope: file };
  if (handler?.type === 'identifier') return { ...base, handler: handler.text };
  if (handler && /function|arrow_function/.test(handler.type)) return { ...base, inlineCalls: callsIn(handler, lang) };
  return base;
}

interface Exported { readonly method: string; readonly node: SyntaxNode }

/** `export function GET`, `export const GET = …`, and `export { handler as GET }`. */
function exportedMethods(root: SyntaxNode): Exported[] {
  const found: Exported[] = [];
  walk(root, (n) => {
    if (n.type === 'export_specifier') found.push({ method: (n.childForFieldName('alias') ?? n.childForFieldName('name'))?.text ?? '', node: n });
    if (n.type !== 'export_statement') return;
    const declaration = n.childForFieldName('declaration');
    for (const d of declaration?.type === 'lexical_declaration' ? args(declaration) : declaration ? [declaration] : []) {
      found.push({ method: d.childForFieldName('name')?.text ?? '', node: d });
    }
  });
  return found.filter((e) => NEXT_METHODS.has(e.method));
}

/** Next.js file-system routes: pages/api/** (any method) and app/**\/route.ts (one route per exported method). */
export function nextRoutes(root: SyntaxNode, file: string, lang: Lang): ExtractedRoute[] {
  const pages = /(?:^|\/)pages\/(api\/.+?)(?:\/index)?\.(?:t|j)sx?$/.exec(file);
  const app = /(?:^|\/)app\/(.+)\/route\.(?:t|j)s$/.exec(file);
  const found = pages?.[1] ?? app?.[1];
  if (!found) return [];
  // "(group)" folders organise files and are not part of the URL.
  const path = `/${found.replace(/(^|\/)\([^)]*\)(?=\/|$)/g, '').replace(/^\//, '').replace(/\[+(?:\.\.\.)?(\w+)\]+/g, ':$1')}`;
  const base = { path, framework: 'next', file };
  const methods = app && !pages ? exportedMethods(root) : [];
  if (methods.length === 0) return [{ ...base, method: 'ANY', line: 1 }];
  return methods.map((e) => ({ ...base, method: e.method, line: lineOf(e.node), inlineCalls: callsIn(e.node, lang) }));
}

const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.js'];

const requireSpec = (n: SyntaxNode | null | undefined): string | undefined =>
  n?.type === 'call_expression' && n.childForFieldName('function')?.text === 'require' ? literal(args(n.childForFieldName('arguments'))[0]) : undefined;

/** Names bound to a relative module by `import x from './y'` or `const x = require('./y')`. */
function localImports(root: SyntaxNode): Map<string, string> {
  const found = new Map<string, string>();
  walk(root, (n) => {
    if (n.type === 'import_statement') {
      const name = args(args(n).find((c) => c.type === 'import_clause') ?? null).find((c) => c.type === 'identifier')?.text;
      const spec = literal(n.childForFieldName('source') ?? undefined);
      if (name && spec) found.set(name, spec);
    }
    const spec = n.type === 'variable_declarator' ? requireSpec(n.childForFieldName('value')) : undefined;
    if (spec) found.set(n.childForFieldName('name')?.text ?? '', spec);
  });
  return found;
}

/** `app.use('/api/users', userRoutes)`: the routes of the imported file are served under the prefix. */
export function expressMounts(root: SyntaxNode, file: string): Mount[] {
  const imports = localImports(root);
  const mounts: Mount[] = [];
  walk(root, (n) => {
    if (n.type !== 'call_expression' || callProperty(n)?.text !== 'use') return;
    const list = args(n.childForFieldName('arguments'));
    const prefix = literal(list[0]);
    const target = list.length > 1 ? list[list.length - 1] : undefined;
    const spec = target?.type === 'identifier' ? imports.get(target.text) : requireSpec(target);
    if (!isPath(prefix) || !spec?.startsWith('.')) return;
    // Every file the specifier could name ("./x.js" may be x.ts); only one that declares routes matters.
    const base = normalize(join(dirname(file), spec));
    const stem = base.replace(/\.[cm]?js$/, '');
    for (const scope of new Set([base, ...JS_EXT.map((ext) => stem + ext)])) mounts.push({ scope, from: file, prefix });
  });
  return mounts;
}
