import { listSourceFiles, readSource } from '../analysis/files';
import { parse } from '../analysis/parser';
import { definitionsIn, indexDefinitions, resolve, type Definition, type SymbolIndex } from '../analysis/symbols';
import { estimateTokens, fileChunks, renderWindow, type CoverageBatch, type FileWindow } from '../investigate/windows';
import { indexedCallSites } from '../investigate/callers';
import { isSecretFile } from '../investigate/secrets';

export type Focus = ReadonlyMap<string, ReadonlyArray<readonly [number, number]>>;

const MAX_CALLEES = 3;
const MAX_CALLEE_LINES = 40;
const MAX_UNIT_LINES = 300;
const MIN_GAP_LINES = 5;

interface Unit {
  readonly file: string;
  readonly windows: readonly FileWindow[];
  /** Whether this unit touches changed lines, for diff-focused scans. */
  readonly focused: boolean;
}

/**
 * Definitions for the repository's source files (the code map's file list, capped at 4,000), parsed once,
 * so a function's callees are found even outside the scanned scope.
 */
export async function repoIndex(repoPath: string): Promise<{ byFile: Map<string, Definition[]>; index: SymbolIndex; callersOf: Map<string, Definition[]> }> {
  const byFile = new Map<string, Definition[]>();
  // Secret files are never quoted to a model, as callee, caller or code under review.
  const files = (await listSourceFiles(repoPath)).files.filter((f) => !isSecretFile(f));
  for (const path of files) {
    const source = await readSource(repoPath, path).catch(() => null);
    const tree = source ? await parse(source.lang, source.text).catch(() => null) : null;
    if (!source || !tree) continue;
    try {
      byFile.set(path, definitionsIn(tree.root, path, source.lang));
    } finally {
      tree.delete();
    }
  }
  const all = [...byFile.values()].flat();
  // Who calls each name, so every function travels with a couple of its call sites.
  const callersOf = new Map<string, Definition[]>();
  for (const d of all) for (const name of d.calls) callersOf.set(name, [...(callersOf.get(name) ?? []), d]);
  return { byFile, index: indexDefinitions(all), callersOf };
}

const slice = (file: string, all: readonly string[], start: number, end: number, role?: 'context'): FileWindow =>
  ({ file, startLine: start, endLine: end, lines: all.slice(start - 1, end), ...(role ? { role } : {}) });

const overlaps = (ranges: ReadonlyArray<readonly [number, number]> | undefined, start: number, end: number): boolean =>
  ranges?.some(([a, b]) => a <= end && b >= start) ?? false;

/** Functions not nested inside another function in the same file (a closure is reviewed with its parent). */
function outermost(defs: readonly Definition[]): Definition[] {
  return defs.filter((d) => !defs.some((o) => o !== d && o.line <= d.line && o.endLine >= d.endLine && (o.line < d.line || o.endLine > d.endLine)));
}

async function calleeWindows(def: Definition, index: SymbolIndex, sources: Map<string, readonly string[]>, repoPath: string): Promise<FileWindow[]> {
  const out: FileWindow[] = [];
  for (const name of def.calls) {
    if (out.length >= MAX_CALLEES) break;
    const callee = resolve(index, name, def.file);
    // Skip itself and anything nested inside it: that code is already in the unit.
    if (!callee || (callee.file === def.file && callee.line >= def.line && callee.endLine <= def.endLine)) continue;
    let lines = sources.get(callee.file);
    if (!lines) {
      const src = await readSource(repoPath, callee.file).catch(() => null);
      if (!src) continue;
      lines = src.text.split('\n');
      sources.set(callee.file, lines);
    }
    out.push(slice(callee.file, lines, callee.line, Math.min(callee.endLine, callee.line + MAX_CALLEE_LINES - 1), 'context'));
  }
  return out;
}

/** One file as review units: each top-level function with its callees, plus module-level code between them. */
async function fileUnits(
  repoPath: string, file: string, defs: readonly Definition[], index: SymbolIndex, callersOf: ReadonlyMap<string, readonly Definition[]>,
  sources: Map<string, readonly string[]>, focus: Focus, budget: number,
): Promise<Unit[]> {
  const src = await readSource(repoPath, file).catch(() => null);
  if (!src) return [];
  const all = src.text.split('\n');
  sources.set(file, all);
  const ranges = focus.get(file);
  const tops = outermost(defs).sort((a, b) => a.line - b.line);
  // No functions (config, routes files, scripts): review the file in plain chunks, as before.
  if (tops.length === 0) return [...fileChunks(file, all, budget, 400)].map((w) => ({ file, windows: [w], focused: overlaps(ranges, w.startLine, w.endLine) }));
  const units: Unit[] = [];
  let cursor = 1;
  const gap = (end: number): void => {
    const lines = all.slice(cursor - 1, end);
    if (end >= cursor && lines.filter((l) => l.trim()).length >= MIN_GAP_LINES) {
      for (const w of fileChunks(file, lines, budget, 400)) {
        const shifted = { ...w, startLine: w.startLine + cursor - 1, endLine: w.endLine + cursor - 1 };
        units.push({ file, windows: [shifted], focused: overlaps(ranges, shifted.startLine, shifted.endLine) });
      }
    }
  };
  for (const def of tops) {
    gap(def.line - 1);
    const end = Math.min(def.endLine, def.line + MAX_UNIT_LINES - 1);
    const context = await calleeWindows(def, index, sources, repoPath);
    const linesOf = async (f: string): Promise<readonly string[] | null> => {
      const cached = sources.get(f);
      if (cached) return cached;
      const src = await readSource(repoPath, f).catch(() => null);
      if (!src) return null;
      const lines = src.text.split('\n');
      sources.set(f, lines);
      return lines;
    };
    const callers = await indexedCallSites(def, callersOf.get(def.name) ?? [], linesOf);
    units.push({ file, windows: [slice(file, all, def.line, end), ...context, ...callers], focused: overlaps(ranges, def.line, def.endLine) });
    // A function longer than one unit continues as plain chunks.
    if (def.endLine > end) {
      for (const w of fileChunks(file, all.slice(end, def.endLine), budget, 400)) {
        units.push({ file, windows: [{ ...w, startLine: w.startLine + end, endLine: w.endLine + end }], focused: overlaps(ranges, end + 1, def.endLine) });
      }
    }
    cursor = Math.max(cursor, def.endLine + 1);
  }
  gap(all.length);
  return units;
}

const cost = (windows: readonly FileWindow[]): number => windows.reduce((n, w) => n + estimateTokens(renderWindow(w)), 0);

/**
 * Review batches built from functions instead of whole files: each function travels with the definitions
 * of up to three functions it calls, so the model can judge it without guessing. In a diff-focused scan,
 * functions touching changed lines go first. Batches fit `budget`; files are marked complete when all
 * their units have been sent.
 */
export async function* unitBatches(repoPath: string, files: readonly string[], budget: number, focus: Focus = new Map()): AsyncGenerator<CoverageBatch> {
  const { byFile, index, callersOf } = await repoIndex(repoPath);
  const sources = new Map<string, readonly string[]>();
  // Changed files first, keeping the caller's risk order within each group.
  const ordered = [...files].sort((a, b) => Number(focus.has(b)) - Number(focus.has(a)));
  let windows: FileWindow[] = [];
  let completed: string[] = [];
  let used = 0;
  const flush = (): CoverageBatch => {
    const batch = { windows, completed, tokens: used };
    windows = [];
    completed = [];
    used = 0;
    return batch;
  };
  for (const file of ordered) {
    const units = await fileUnits(repoPath, file, byFile.get(file) ?? [], index, callersOf, sources, focus, budget);
    units.sort((a, b) => Number(b.focused) - Number(a.focused));
    for (const unit of units) {
      // Context already in this batch isn't sent twice.
      const fresh = unit.windows.filter((w) => !windows.some((x) => x.file === w.file && x.startLine === w.startLine && x.endLine === w.endLine));
      let add = fresh;
      if (cost(add) > budget) add = fresh.slice(0, 1); // Too big with context: send the function alone.
      if (windows.length > 0 && used + cost(add) > budget) yield flush();
      windows.push(...add);
      used += cost(add);
    }
    completed.push(file);
  }
  if (windows.length > 0) yield flush();
}
