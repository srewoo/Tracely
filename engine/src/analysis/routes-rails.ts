import { lineOf, unquote, type SyntaxNode } from './parser';
import { args, trimTrailingSlashes, type ExtractedRoute } from './route-helpers';

const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete']);
type Action = 'index' | 'create' | 'new' | 'show' | 'edit' | 'update' | 'destroy';
const ACTIONS: Readonly<Record<Action, readonly [string, 'collection' | 'member', string]>> = {
  index: ['GET', 'collection', ''], create: ['POST', 'collection', ''], new: ['GET', 'collection', '/new'],
  show: ['GET', 'member', ''], edit: ['GET', 'member', '/edit'], update: ['PATCH|PUT', 'member', ''], destroy: ['DELETE', 'member', ''],
};

/** Where the current block's routes hang: nested ones, and `member` / `collection` ones. */
interface Scope { readonly prefix: string; readonly member: string; readonly collection: string }

const word = (text: string): string => unquote(text.replace(/^:/, ''));
const singular = (name: string): string => name.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
const join = (prefix: string, sub: string): string => trimTrailingSlashes(`${prefix}/${sub.replace(/^\/+/, '')}`) || '/';

const option = (list: readonly SyntaxNode[], key: string): SyntaxNode | undefined =>
  list.find((a) => a.type === 'pair' && word(a.childForFieldName('key')?.text ?? '') === key)?.childForFieldName('value') ?? undefined;

/** `:show`, `[:show, :update]`, or `%i[show update]`. */
const words = (n: SyntaxNode | undefined): string[] => (!n ? [] : (n.type.endsWith('array') ? args(n) : [n]).map((c) => word(c.text)));

function actionsFor(list: readonly SyntaxNode[], plural: boolean): Action[] {
  const all = (Object.keys(ACTIONS) as Action[]).filter((a) => plural || a !== 'index');
  const only = option(list, 'only');
  if (only) return all.filter((a) => words(only).includes(a));
  return all.filter((a) => !words(option(list, 'except')).includes(a));
}

function resource(call: SyntaxNode, list: readonly SyntaxNode[], name: string, scope: Scope, file: string, plural: boolean): { routes: ExtractedRoute[]; inner: Scope } {
  const path = option(list, 'path');
  const param = word(option(list, 'param')?.text ?? 'id');
  const base = join(scope.prefix, path ? word(path.text) : name);
  const member = plural ? `${base}/:${param}` : base;
  const routes = actionsFor(list, plural).map((action) => {
    const [method, on, suffix] = ACTIONS[action];
    return { method, path: `${on === 'member' ? member : base}${suffix}`, framework: 'rails', file, line: lineOf(call) };
  });
  const nested = plural ? `${base}/:${singular(name)}_${param}` : base;
  return { routes, inner: { prefix: nested, member, collection: base } };
}

function verbRoute(call: SyntaxNode, verb: string, list: readonly SyntaxNode[], scope: Scope, file: string): ExtractedRoute | null {
  const first = list[0];
  const target = first?.type === 'pair' ? first.childForFieldName('key') : first;
  if (!target) return null;
  const on = word(option(list, 'on')?.text ?? '');
  const prefix = on === 'collection' ? scope.collection : on === 'member' ? scope.member : scope.prefix;
  const handler = (option(list, 'to') ?? (first?.type === 'pair' ? first.childForFieldName('value') : undefined))?.text.match(/#(\w+)/)?.[1];
  return { method: verb.toUpperCase(), path: join(prefix, word(target.text)), framework: 'rails', file, line: lineOf(call), ...(handler ? { handler } : {}) };
}

/** The prefix a `namespace`, `scope`, `member`, or `collection` block moves its contents to. */
function blockScope(name: string, list: readonly SyntaxNode[], scope: Scope): Scope {
  if (name === 'member') return { ...scope, prefix: scope.member };
  if (name === 'collection') return { ...scope, prefix: scope.collection };
  if (name !== 'namespace' && name !== 'scope') return scope;
  const path = option(list, 'path') ?? (list[0]?.type !== 'pair' ? list[0] : undefined);
  if (!path) return scope;
  const prefix = join(scope.prefix, word(path.text));
  return { prefix, member: prefix, collection: prefix };
}

// Real route files nest a handful of blocks; this only keeps a hostile one from overflowing the stack.
const MAX_DEPTH = 200;

function visit(n: SyntaxNode, scope: Scope, file: string, out: ExtractedRoute[], depth = 0): void {
  if (depth > MAX_DEPTH) return;
  const name = n.type === 'call' ? n.childForFieldName('method')?.text ?? '' : '';
  const list = args(n.childForFieldName('arguments'));
  const block = n.childForFieldName('block');
  if (name === 'resources' || name === 'resource') {
    for (const symbol of list.filter((a) => a.type === 'simple_symbol' || a.type === 'string')) {
      const made = resource(n, list, word(symbol.text), scope, file, name === 'resources');
      out.push(...made.routes);
      if (block) visit(block, made.inner, file, out, depth + 1);
    }
    return;
  }
  const route = VERBS.has(name) ? verbRoute(n, name, list, scope, file) : null;
  if (route) out.push(route);
  const inner = blockScope(name, list, scope);
  for (const child of args(n)) visit(child, inner, file, out, depth + 1);
}

/** Rails: config/routes.rb, including resources, nested blocks, namespaces, and scopes. */
export function railsRoutes(root: SyntaxNode, file: string): ExtractedRoute[] {
  if (!/(^|\/)config\/routes\.rb$/.test(file)) return [];
  const out: ExtractedRoute[] = [];
  visit(root, { prefix: '', member: '', collection: '' }, file, out);
  return out;
}
