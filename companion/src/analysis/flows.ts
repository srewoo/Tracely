import { createHash } from 'node:crypto';
import type { MappedFlow, TestLink } from '@tracely/shared';
import type { ExtractedRoute } from './routes';
import { methodMatch, pathMatch, specificity, type ClientCall } from './client-calls';
import { languageOf } from './parser';
import { isTestFile } from './tests';
import { resolve, type Definition, type SymbolIndex } from './symbols';

const MAX_DEPTH = 4;
const MAX_STEPS = 10;

const MAX_LIBRARY_FLOWS = 25;

const hashId = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 10);
const flowId = (r: ExtractedRoute): string => hashId(`${r.method} ${r.path} ${r.file}:${r.line}`);

/** Follows calls from the handler through functions defined in this repository, breadth-first. */
function traceCalls(start: readonly string[], fromFile: string, index: SymbolIndex): MappedFlow['steps'] {
  const steps: MappedFlow['steps'][number][] = [];
  const seen = new Set<string>();
  let frontier = start.map((name) => ({ name, from: fromFile }));
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0 && steps.length < MAX_STEPS; depth++) {
    const next: typeof frontier = [];
    for (const { name, from } of frontier) {
      const def = resolve(index, name, from);
      const key = def ? `${def.file}:${def.line}` : '';
      if (!def || seen.has(key) || steps.length >= MAX_STEPS) continue;
      seen.add(key);
      steps.push({ label: `Calls ${def.name}()`, file: def.file, line: def.line });
      next.push(...def.calls.map((c) => ({ name: c, from: def.file })));
    }
    frontier = next;
  }
  return steps;
}

const testsFor = (steps: MappedFlow['steps'], tests: readonly TestLink[]): string[] => {
  const files = new Set(steps.map((s) => s.file));
  return tests.filter((t) => t.covers.some((c) => files.has(c))).map((t) => t.test);
};

/**
 * Public by the language's own convention. ponytail: only Go and Python have one Tracely can read from a
 * name; elsewhere every function counts until export/visibility modifiers are recorded on definitions.
 */
function isPublic(d: Definition): boolean {
  const lang = languageOf(d.file);
  if (lang === 'go') return /^[A-Z]/.test(d.name);
  if (lang === 'python') return !d.name.startsWith('_');
  return true;
}

/**
 * For libraries with no HTTP routes: flows start at public functions nothing else in the repository
 * calls (the API a user of the library would call), deepest first.
 */
export function buildLibraryFlows(defs: readonly Definition[], index: SymbolIndex, tests: readonly TestLink[]): MappedFlow[] {
  const source = defs.filter((d) => !isTestFile(d.file));
  const called = new Set(source.flatMap((d) => d.calls));
  return source
    .filter((d) => isPublic(d) && !called.has(d.name))
    .map((d) => {
      const steps = [{ label: `${d.name}()`, file: d.file, line: d.line }, ...traceCalls(d.calls, d.file, index)].slice(0, MAX_STEPS);
      return { id: hashId(`fn ${d.file}:${d.line}`), name: `${d.name}()`, entry: { file: d.file, line: d.line }, steps, tests: testsFor(steps, tests), inferred: true as const };
    })
    .filter((f) => f.steps.length > 1)
    .sort((a, b) => b.steps.length - a.steps.length || a.name.localeCompare(b.name))
    .slice(0, MAX_LIBRARY_FLOWS);
}

/** The innermost function around a line, for naming the UI code that makes a call. */
export function callerOf(defs: readonly Definition[], file: string, line: number): Definition | undefined {
  return defs
    .filter((d) => d.file === file && d.line <= line && line <= d.endLine)
    .sort((a, b) => (a.endLine - a.line) - (b.endLine - b.line))[0];
}

const MAX_CALLERS = 2;

const callerLabel = (call: ClientCall, caller: Definition | undefined): string =>
  `UI: ${caller ? `${caller.name}()` : call.file.split('/').pop() ?? call.file} calls ${call.method} ${call.path}`;

/** The routes each client call most likely hits: the most specific path, never every route that fits. */
function callsByRoute(routes: readonly ExtractedRoute[], calls: readonly ClientCall[]): Map<ExtractedRoute, ClientCall[]> {
  const byRoute = new Map<ExtractedRoute, ClientCall[]>();
  for (const call of calls) {
    const fits = routes
      .filter((r) => methodMatch(call.method, r.method) && pathMatch(call.path, r.path) > 0)
      .map((route) => ({ route, rank: specificity(call.path, route.path) }));
    const best = Math.max(...fits.map((f) => f.rank));
    for (const { route } of fits.filter((f) => f.rank === best)) byRoute.set(route, [...(byRoute.get(route) ?? []), call]);
  }
  return byRoute;
}

/**
 * Route flows, each starting at up to two UI functions that call it when the frontend lives in the same
 * repository. Also returns how many client calls were linked to some route.
 */
export function buildFlows(
  routes: readonly ExtractedRoute[], index: SymbolIndex, tests: readonly TestLink[],
  calls: readonly ClientCall[] = [], defs: readonly Definition[] = [],
): MappedFlow[] {
  const callers = callsByRoute(routes, calls);
  return routes.map((route) => {
    const ui = (callers.get(route) ?? []).slice(0, MAX_CALLERS).map((c) => ({ label: callerLabel(c, callerOf(defs, c.file, c.line)), file: c.file, line: c.line }));
    const handler = route.handler ? resolve(index, route.handler, route.file) : undefined;
    const entryStep = { label: `${route.method} ${route.path}${route.handler ? ` → ${route.handler}` : ''}`, file: route.file, line: route.line };
    const handlerStep = handler && handler.file !== route.file ? [{ label: `Handler ${handler.name}()`, file: handler.file, line: handler.line }] : [];
    const downstream = handler ? traceCalls(handler.calls, handler.file, index) : traceCalls(route.inlineCalls ?? [], route.file, index);
    const steps = [...ui, entryStep, ...handlerStep, ...downstream].slice(0, MAX_STEPS);
    return {
      id: flowId(route),
      name: `${route.method} ${route.path}`,
      entry: { file: route.file, line: route.line },
      steps,
      tests: testsFor(steps, tests),
      inferred: true as const,
    };
  });
}

/** Client calls that some route in this repository serves. */
export const linkedCalls = (routes: readonly ExtractedRoute[], calls: readonly ClientCall[]): number =>
  calls.filter((c) => routes.some((r) => methodMatch(c.method, r.method) && pathMatch(c.path, r.path) > 0)).length;

const MAX_UI_FLOWS = 25;

/**
 * For a frontend whose API lives elsewhere: flows start at each UI function that calls an endpoint,
 * and follow what it calls in this repository.
 */
export function buildUiFlows(calls: readonly ClientCall[], defs: readonly Definition[], index: SymbolIndex, tests: readonly TestLink[]): MappedFlow[] {
  const seen = new Set<string>();
  const flows: MappedFlow[] = [];
  for (const call of calls) {
    if (isTestFile(call.file)) continue;
    const caller = callerOf(defs, call.file, call.line);
    const key = `${caller ? `${caller.file}:${caller.line}` : call.file} ${call.method} ${call.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const start = caller ? [{ label: `${caller.name}()`, file: caller.file, line: caller.line }] : [];
    const request = { label: `${call.method} ${call.path} (served outside this repository)`, file: call.file, line: call.line };
    const steps = [...start, request, ...(caller ? traceCalls(caller.calls, caller.file, index) : [])].slice(0, MAX_STEPS);
    flows.push({
      id: hashId(`ui ${key}`), name: `${caller ? `${caller.name}()` : call.file.split('/').pop() ?? call.file} → ${call.method} ${call.path}`,
      entry: { file: call.file, line: call.line }, steps, tests: testsFor(steps, tests), inferred: true as const,
    });
    if (flows.length >= MAX_UI_FLOWS) break;
  }
  return flows;
}
