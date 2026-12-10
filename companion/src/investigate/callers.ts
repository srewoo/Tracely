import { familyOf, languageOf } from '../analysis/parser';
import { isTestFile } from '../analysis/tests';
import type { Definition } from '../analysis/symbols';
import { runGit } from '../repo/git';
import { EXCLUDES, parseGrep } from './rank';
import type { FileWindow } from './windows';

/**
 * Call sites of a function, shown beside it so a reviewer can tell whether a failing input can actually
 * arrive. In 340 judged findings on real services, 155 of 285 false alarms were inputs the callers,
 * validation, or framework already ruled out: the function had been read alone.
 */
export const MAX_CALLERS = 2;
const PAD = 5;
/** Names this generic match calls everywhere; showing one of hundreds of call sites says nothing. */
const GENERIC = new Set(['get', 'set', 'run', 'init', 'new', 'main', 'string', 'error', 'close', 'start', 'stop', 'handle', 'call', 'apply', 'update', 'create', 'delete', 'list', 'parse', 'format', 'validate', 'execute', 'process', 'send', 'read', 'write', 'load', 'save']);
const MAX_SITES = 40;

const callPattern = (name: string): RegExp => new RegExp(`(^|[^\\w$])${name.replace(/[$]/g, '\\$')}\\s*(<[^>()]*>)?\\s*\\(`);
const definesIt = (line: string, name: string): boolean =>
  new RegExp(`\\b(def|func|function|fn|async\\s+function)\\s+(\\([^)]*\\)\\s*)?${name.replace(/[$]/g, '\\$')}\\b`).test(line);

export const isGenericName = (name: string): boolean => name.length < 4 || GENERIC.has(name.toLowerCase());

/** A same-named function in another language is never the one being called. */
const sameFamily = (a: string, b: string): boolean => {
  const la = languageOf(a);
  const lb = languageOf(b);
  return la !== null && lb !== null && familyOf(la) === familyOf(lb);
};

const window = (file: string, lines: readonly string[], line: number): FileWindow => {
  const start = Math.max(1, line - PAD);
  const end = Math.min(lines.length, line + PAD);
  return { file, startLine: start, endLine: end, lines: lines.slice(start - 1, end), role: 'caller' };
};

/**
 * Call sites from the parsed symbol index (scan units): definitions whose calls include `def.name`, with
 * the first line inside each that calls it. Other files first; tests never count.
 */
export async function indexedCallSites(
  def: Definition, callers: readonly Definition[], linesOf: (file: string) => Promise<readonly string[] | null>, max = MAX_CALLERS,
): Promise<FileWindow[]> {
  if (isGenericName(def.name)) return [];
  const candidates = callers
    .filter((c) => !isTestFile(c.file) && sameFamily(c.file, def.file) && !(c.file === def.file && c.line >= def.line && c.endLine <= def.endLine))
    .sort((a, b) => Number(a.file === def.file) - Number(b.file === def.file));
  if (candidates.length > MAX_SITES) return [];
  const re = callPattern(def.name);
  const out: FileWindow[] = [];
  for (const c of candidates) {
    if (out.length >= max) break;
    const lines = await linesOf(c.file);
    if (!lines) continue;
    for (let n = c.line; n <= c.endLine && n <= lines.length; n++) {
      const text = lines[n - 1] ?? '';
      if (re.test(text) && !definesIt(text, def.name)) { out.push(window(c.file, lines, n)); break; }
    }
  }
  return out;
}

/** Call sites by grep (the second review, which looks at a few functions only). */
export async function grepCallSites(
  repoPath: string, name: string, def: { file: string; start: number; end: number }, linesOf: (file: string) => Promise<readonly string[] | null>, max = MAX_CALLERS,
): Promise<FileWindow[]> {
  if (isGenericName(name)) return [];
  const { stdout } = await runGit(['grep', '-n', '-I', '-w', '-F', '--no-color', '-e', name, '--', '.', ...EXCLUDES], { cwd: repoPath, okCodes: [1] });
  const hits = [...parseGrep(stdout)].flatMap(([file, lines]) => lines.map((line) => ({ file, line })))
    .filter((h) => !isTestFile(h.file) && sameFamily(h.file, def.file) && !(h.file === def.file && h.line >= def.start && h.line <= def.end));
  if (hits.length > MAX_SITES) return [];
  const re = callPattern(name);
  const out: FileWindow[] = [];
  for (const h of hits.sort((a, b) => Number(a.file === def.file) - Number(b.file === def.file))) {
    if (out.length >= max) break;
    const lines = await linesOf(h.file);
    const text = lines?.[h.line - 1] ?? '';
    if (lines && re.test(text) && !definesIt(text, name) && !out.some((w) => w.file === h.file && Math.abs(w.startLine + PAD - h.line) <= PAD)) out.push(window(h.file, lines, h.line));
  }
  return out;
}
