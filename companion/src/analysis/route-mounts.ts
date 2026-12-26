import { joinPath, type ExtractedRoute, type Mount } from './route-helpers';

const MAX_DEPTH = 5;
// Real routers are mounted once or twice. Without limits a file of cross-mounts multiplies without end.
export const MAX_PREFIXES = 16;
export const MAX_ROUTES = 5000;

/** Every prefix a router is served under, following routers mounted on routers. */
function prefixesOf(scope: string, byScope: ReadonlyMap<string, readonly Mount[]>, depth: number, seen: Map<string, string[]>): string[] {
  const mounts = depth < MAX_DEPTH ? byScope.get(scope) : undefined;
  if (!mounts) return [''];
  const key = `${depth} ${scope}`;
  const known = seen.get(key);
  if (known) return known;
  const found = new Set<string>();
  for (const m of mounts) {
    for (const outer of prefixesOf(m.from, byScope, depth + 1, seen)) {
      if (found.size < MAX_PREFIXES) found.add(outer ? joinPath(outer, m.prefix) : m.prefix);
    }
  }
  const result = [...found];
  seen.set(key, result);
  return result;
}

/** Puts mounted prefixes in front of route paths, and drops routes that end up identical. */
export function applyMounts(routes: readonly ExtractedRoute[], mounts: readonly Mount[]): ExtractedRoute[] {
  const byScope = new Map<string, Mount[]>();
  for (const m of mounts) {
    const list = byScope.get(m.scope) ?? [];
    if (list.length < MAX_PREFIXES) list.push(m);
    byScope.set(m.scope, list);
  }
  const seen = new Map<string, string[]>();
  const out = new Map<string, ExtractedRoute>();
  for (const { scope, ...route } of routes) {
    if (out.size >= MAX_ROUTES) break;
    for (const prefix of scope ? prefixesOf(scope, byScope, 0, seen) : ['']) {
      const path = prefix ? joinPath(prefix, route.path) : route.path;
      out.set(`${route.method} ${path} ${route.file}`, { ...route, path });
    }
  }
  return [...out.values()];
}
