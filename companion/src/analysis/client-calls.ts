import { lineOf, unquote, walk, type SyntaxNode } from './parser';

/**
 * HTTP calls made from frontend code (fetch, axios, Angular HttpClient, ky, …), so a flow can start at
 * the UI function that calls an endpoint and continue into the backend route that serves it.
 */
export interface ClientCall {
  readonly method: string;
  /** Path only, with dynamic segments as ":param"; e.g. /api/orders/:param. */
  readonly path: string;
  readonly file: string;
  readonly line: number;
}

/** Objects whose .get/.post are HTTP requests, never route declarations. */
export const CLIENT_OBJECTS = /^(axios|ky|got|superagent|\$http|http|httpClient|api|apiClient|client|request|fetcher|instance|service)$/i;
const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head']);

/** The object a member call is made on: `axios` for axios.get, `http` for this.http.get. */
function objectName(member: SyntaxNode): string | undefined {
  const object = member.childForFieldName('object');
  if (!object) return undefined;
  if (object.type === 'identifier') return object.text;
  if (object.type === 'member_expression') return object.childForFieldName('property')?.text;
  return undefined;
}

/**
 * A URL argument as a path: string or template literal, with `${…}` replaced by ":param". A template
 * that starts with a base (`${API_URL}/orders`) keeps the part after it; absolute URLs keep their path.
 */
export function urlPath(node: SyntaxNode | undefined): string | undefined {
  if (!node) return undefined;
  let text: string;
  if (node.type === 'string') text = unquote(node.text);
  else if (node.type === 'template_string') {
    text = unquote(node.text).replace(/\$\{[^}]*\}/g, '\uE000');
    // A leading substitution is the base URL; drop it.
    text = text.replace(/^\uE000(?=\/)/, '').replace(/\uE000/g, ':param');
  } else return undefined;
  const absolute = /^https?:\/\/[^/]+(\/.*)?$/i.exec(text);
  if (absolute) text = absolute[1] ?? '/';
  const path = text.split(/[?#]/)[0] ?? '';
  return path.startsWith('/') && !path.includes(':param:') ? path.replace(/\/+$/, '') || '/' : undefined;
}

function optionMethod(options: SyntaxNode | undefined): string | undefined {
  if (options?.type !== 'object') return undefined;
  for (const pair of options.namedChildren) {
    if (pair?.type !== 'pair') continue;
    if (pair.childForFieldName('key')?.text.replace(/['"]/g, '') !== 'method') continue;
    const value = pair.childForFieldName('value');
    return value?.type === 'string' ? unquote(value.text).toUpperCase() : undefined;
  }
  return undefined;
}

function optionUrl(options: SyntaxNode | undefined): SyntaxNode | undefined {
  if (options?.type !== 'object') return undefined;
  for (const pair of options.namedChildren) {
    if (pair?.type === 'pair' && pair.childForFieldName('key')?.text.replace(/['"]/g, '') === 'url') return pair.childForFieldName('value') ?? undefined;
  }
  return undefined;
}

const argList = (n: SyntaxNode): SyntaxNode[] => n.childForFieldName('arguments')?.namedChildren.filter((c): c is SyntaxNode => c !== null) ?? [];

function clientCall(n: SyntaxNode, file: string): ClientCall | null {
  if (n.type !== 'call_expression') return null;
  const fn = n.childForFieldName('function');
  const list = argList(n);
  if (!fn) return null;
  const done = (method: string | undefined, url: SyntaxNode | undefined): ClientCall | null => {
    const path = urlPath(url);
    return path ? { method: method ?? 'GET', path, file, line: lineOf(n) } : null;
  };
  // fetch('/api/x', { method: 'POST' }) and window.fetch(...)
  const callee = fn.type === 'identifier' ? fn.text : fn.type === 'member_expression' ? fn.childForFieldName('property')?.text : undefined;
  if (callee === 'fetch' || callee === '$fetch' || callee === 'useFetch') return done(optionMethod(list[1]), list[0]);
  // axios('/api/x') / axios({ url, method })
  if (fn.type === 'identifier' && /^(axios|ky|got)$/.test(fn.text)) {
    return list[0]?.type === 'object' ? done(optionMethod(list[0]), optionUrl(list[0])) : done(optionMethod(list[1]), list[0]);
  }
  if (fn.type !== 'member_expression' || !callee) return null;
  const object = objectName(fn);
  if (!object || !CLIENT_OBJECTS.test(object)) return null;
  if (VERBS.has(callee)) return done(callee.toUpperCase(), list[0]);
  if (callee === 'request') return done(optionMethod(list[0]), optionUrl(list[0]));
  return null;
}

/** Every HTTP call in a JavaScript or TypeScript file whose URL is a literal path. */
export function clientCallsIn(root: SyntaxNode, file: string): ClientCall[] {
  const calls: ClientCall[] = [];
  walk(root, (n) => {
    const call = clientCall(n, file);
    if (call) calls.push(call);
  });
  return calls;
}

const segments = (path: string): string[] => path.split('/').filter(Boolean);
const isParam = (s: string): boolean => /^(:|\{|<|\[|\*)/.test(s);

/**
 * How well a client path matches a route path: 2 for an exact match, 1 when the route is mounted under
 * a prefix the extractor can't see (router mounted at /api), 0 for no match. Parameters match anything.
 */
export function pathMatch(client: string, route: string): number {
  const c = segments(client);
  const r = segments(route);
  if (r.length === 0 || c.length < r.length || c.length - r.length > 2) return 0;
  const offset = c.length - r.length;
  const ok = r.every((seg, i) => {
    const mine = c[i + offset] ?? '';
    return isParam(seg) || isParam(mine) || seg.toLowerCase() === mine.toLowerCase();
  });
  if (!ok) return 0;
  // A suffix match needs at least one literal segment, or every "/:id" would match everything.
  if (offset > 0 && r.every(isParam)) return 0;
  return offset === 0 ? 2 : 1;
}

/** Route methods can be ANY or a list (Flask: GET|POST). */
export const methodMatch = (client: string, route: string): boolean => route === 'ANY' || route.split('|').includes(client);
