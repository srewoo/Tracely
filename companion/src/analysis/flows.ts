import { createHash } from 'node:crypto';
import type { MappedFlow, TestLink } from '@tracely/shared';
import type { ExtractedRoute } from './routes';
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

export function buildFlows(routes: readonly ExtractedRoute[], index: SymbolIndex, tests: readonly TestLink[]): MappedFlow[] {
  return routes.map((route) => {
    const handler = route.handler ? resolve(index, route.handler, route.file) : undefined;
    const entryStep = { label: `${route.method} ${route.path}${route.handler ? ` → ${route.handler}` : ''}`, file: route.file, line: route.line };
    const handlerStep = handler && handler.file !== route.file ? [{ label: `Handler ${handler.name}()`, file: handler.file, line: handler.line }] : [];
    const calls = handler ? traceCalls(handler.calls, handler.file, index) : traceCalls(route.inlineCalls ?? [], route.file, index);
    const steps = [entryStep, ...handlerStep, ...calls].slice(0, MAX_STEPS);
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
