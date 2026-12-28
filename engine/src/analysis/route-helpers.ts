import { walk, type SyntaxNode } from './parser';

export interface ExtractedRoute {
  readonly method: string;
  readonly path: string;
  readonly framework: string;
  readonly file: string;
  readonly line: number;
  readonly handler?: string;
  /** Calls made by an inline handler, when the handler isn't a named function. */
  readonly inlineCalls?: readonly string[];
  /** The router this route is registered on (a file or a function), for prefixes mounted elsewhere. */
  readonly scope?: string;
}

/** `scope` is served under `prefix` of the router `from`. */
export interface Mount {
  readonly scope: string;
  readonly from: string;
  readonly prefix: string;
}

export const isPath = (s: string | undefined): s is string => typeof s === 'string' && s.startsWith('/');
export const args = (n: SyntaxNode | null): SyntaxNode[] => n?.namedChildren.filter((c): c is SyntaxNode => c !== null) ?? [];
export const withSlash = (p: string): string => (p.startsWith('/') ? p : `/${p}`);

/** Without trailing slashes, keeping at least `keep` characters. A regex for this is quadratic on long runs. */
export function trimTrailingSlashes(path: string, keep = 0): string {
  let end = path.length;
  while (end > keep && path[end - 1] === '/') end--;
  return path.slice(0, end);
}

/** A router's prefix in front of a route path; "/" on a prefixed router is the prefix itself. */
export function joinPath(prefix: string, path: string): string {
  if (!prefix) return path || '/';
  const base = trimTrailingSlashes(withSlash(prefix));
  return `${base}${path === '/' ? '' : path && withSlash(path)}` || '/';
}

/** Text of the first string literal inside a node (C#, PHP, and Rust wrap it in *_content nodes). */
export function firstString(node: SyntaxNode | null | undefined): string | undefined {
  let found: string | undefined;
  if (node) walk(node, (n) => { if (found === undefined && /^string(_literal)?_content$/.test(n.type)) found = n.text; });
  return found;
}
