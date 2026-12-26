import type { Route } from '@tracely/shared';
import { methodMatch, pathMatch } from '../analysis/client-calls';

/** Path prefixes that say nothing about which service owns an endpoint. */
const GENERIC = new Set(['api', 'v1', 'v2', 'v3', 'rest', 'internal']);
const isParam = (s: string): boolean => /^(:|\{|<|\[|\*)/.test(s);
const segments = (path: string): string[] => path.split('/').filter(Boolean).map((s) => s.toLowerCase());

/** The first literal segment that is not a generic prefix; undefined when a parameter comes first. */
export function routeKey(path: string): string | undefined {
  for (const seg of segments(path)) {
    if (isParam(seg)) return undefined;
    if (!GENERIC.has(seg)) return seg;
  }
  return undefined;
}

export type Verdict =
  | { readonly kind: 'ok' }
  | { readonly kind: 'method'; readonly served: string[] }
  | { readonly kind: 'path'; readonly closest: Route[] };

/** Leading segments two paths share once generic prefixes are dropped (parameters match anything). */
function sharedLeading(a: string, b: string): number {
  const x = segments(a).filter((s) => !GENERIC.has(s));
  const y = segments(b).filter((s) => !GENERIC.has(s));
  let n = 0;
  while (n < x.length && n < y.length && (isParam(x[n] ?? '') || isParam(y[n] ?? '') || x[n] === y[n])) n++;
  return n;
}

/** Up to three routes that share the most leading segments with the call, so a rename is visible. */
export function closestRoutes(path: string, routes: readonly Route[]): Route[] {
  const seen = new Set<string>();
  return routes
    .map((route) => ({ route, score: sharedLeading(path, route.path) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.route.path.length - b.route.path.length)
    .map((c) => c.route)
    .filter((r) => (seen.has(r.path) ? false : (seen.add(r.path), true)))
    .slice(0, 3);
}

/** A route without its generic prefix, for clients that add "/api" to every call in one place (a base URL). */
const unprefixed = (path: string): string => {
  const parts = path.split('/').filter(Boolean);
  while (parts.length > 1 && GENERIC.has((parts[0] ?? '').toLowerCase())) parts.shift();
  return `/${parts.join('/')}`;
};

const serves = (call: string, route: string): boolean => pathMatch(call, route) > 0 || pathMatch(call, unprefixed(route)) > 0;

/** Whether a route in `routes` serves this call: ok, path served under other methods, or no such path. */
export function judgeCall(method: string, path: string, routes: readonly Route[]): Verdict {
  const byPath = routes.filter((r) => serves(path, r.path));
  if (byPath.some((r) => methodMatch(method.toUpperCase(), r.method.toUpperCase()))) return { kind: 'ok' };
  if (byPath.length > 0) {
    const served = [...new Set(byPath.flatMap((r) => r.method.toUpperCase().split('|')))];
    return { kind: 'method', served };
  }
  return { kind: 'path', closest: closestRoutes(path, routes) };
}
