import { TracelyError, type Finding, type Run } from '@tracely/shared';
import { readRepoText } from '../repo-read';

const WINDOW = 200;

/** The first line of an excerpt worth searching for: long enough to be distinctive. */
const anchorLine = (excerpt: string): string | undefined => excerpt.split('\n').map((l) => l.trim()).find((l) => l.length >= 4);

/** Line shift that puts the excerpt back where it now lives, or null if it can't be found nearby. */
function locate(lines: readonly string[], startLine: number, anchor: string): number | null {
  if (lines[startLine - 1]?.trim() === anchor) return 0;
  for (let d = 1; d <= WINDOW; d++) {
    if (lines[startLine - 1 - d]?.trim() === anchor) return -d;
    if (lines[startLine - 1 + d]?.trim() === anchor) return d;
  }
  return null;
}

async function reanchorFinding(f: Finding, read: (file: string) => Promise<string[] | null>): Promise<Finding> {
  const deltas = new Map<string, number>();
  let lost = false;
  for (const e of f.evidence) {
    if (e.type === 'test' || deltas.has(e.file)) continue;
    const anchor = anchorLine(e.excerpt);
    const lines = await read(e.file);
    if (!anchor) continue;
    const delta = lines ? locate(lines, e.startLine, anchor) : null;
    if (delta === null) lost = true;
    else deltas.set(e.file, delta);
  }
  const shift = (file: string, line: number): number => Math.max(1, line + (deltas.get(file) ?? 0));
  return {
    ...f,
    evidence: f.evidence.map((e) => (e.type === 'test' ? e : { ...e, startLine: shift(e.file, e.startLine), endLine: shift(e.file, e.endLine) })),
    flow: { ...f.flow, steps: f.flow.steps.map((s) => ({ ...s, line: shift(s.file, s.line) })) },
    ...(lost ? { outdated: true } : {}),
  };
}

/** Moves findings to where their code is now; marks them outdated when the code is gone. Read-only. */
export async function reanchorRun(run: Run, repoPath: string): Promise<Run> {
  const cache = new Map<string, Promise<string[] | null>>();
  const read = (file: string): Promise<string[] | null> => {
    if (!cache.has(file)) cache.set(file, readRepoText(repoPath, file).then((t) => t?.split('\n') ?? null));
    return cache.get(file) ?? Promise.resolve(null);
  };
  try {
    return { ...run, findings: await Promise.all(run.findings.map((f) => reanchorFinding(f, read))) };
  } catch (err) {
    // Past results stay readable when the browser wants its permission for the folder confirmed again.
    if (err instanceof TracelyError && err.code === 'FOLDER_ACCESS') return run;
    throw err;
  }
}
