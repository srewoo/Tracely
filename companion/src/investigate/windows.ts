import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { FileHits } from './rank';

export interface FileWindow {
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly lines: readonly string[];
  /**
   * Supporting code shown so the code under review can be judged, not reviewed itself: a function it calls
   * (context), or a place that calls it (caller), which shows what inputs can actually arrive.
   */
  readonly role?: 'context' | 'caller';
}

// With large context windows the token budget is the real limit; this only stops a flood of weak matches.
const MAX_FILES = 60;

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export function mergeRanges(hitLines: readonly number[], pad: number, maxLine: number): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const line of [...hitLines].sort((a, b) => a - b)) {
    const start = Math.max(1, line - pad);
    const end = Math.min(maxLine, line + pad);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  return ranges;
}

export function renderWindow(w: FileWindow): string {
  const body = w.lines.map((text, i) => `${w.startLine + i}| ${text}`).join('\n');
  const role = w.role === 'context' ? ', context: called by the code under review' : w.role === 'caller' ? ', context: calls the code under review' : '';
  return `--- ${w.file} (lines ${w.startLine}-${w.endLine}${role})\n${body}`;
}

export async function readInsideRepo(repoPath: string, file: string): Promise<string[] | null> {
  const full = join(repoPath, file);
  if ((await lstat(full)).isSymbolicLink()) return null;
  const [real, root] = await Promise.all([realpath(full), realpath(repoPath)]);
  if (!real.startsWith(root + sep)) return null;
  return (await readFile(real, 'utf8')).split('\n');
}

function truncate(w: FileWindow, budget: number): FileWindow {
  const kept: string[] = [];
  let used = estimateTokens(`--- ${w.file} (lines ${w.startLine}-${w.endLine})`);
  for (const text of w.lines) {
    used += estimateTokens(text) + 2;
    if (used > budget) break;
    kept.push(text);
  }
  const lines = kept.length > 0 ? kept : w.lines.slice(0, 1);
  return { ...w, lines, endLine: w.startLine + lines.length - 1 };
}

export async function buildWindows(
  repoPath: string,
  ranked: readonly FileHits[],
  budgetTokens: number,
  pad = 40,
): Promise<FileWindow[]> {
  const windows: FileWindow[] = [];
  let used = 0;
  for (const hit of ranked.slice(0, MAX_FILES)) {
    const all = await readInsideRepo(repoPath, hit.file);
    if (!all) continue;
    for (const [startLine, endLine] of mergeRanges(hit.lines, pad, all.length)) {
      const window: FileWindow = { file: hit.file, startLine, endLine, lines: all.slice(startLine - 1, endLine) };
      const cost = estimateTokens(renderWindow(window));
      if (used + cost > budgetTokens) return windows.length > 0 ? windows : [truncate(window, budgetTokens)];
      windows.push(window);
      used += cost;
    }
  }
  return windows;
}

export interface CoverageBatch {
  readonly windows: readonly FileWindow[];
  /** Files whose last piece is in this batch, so they have now been sent in full. */
  readonly completed: readonly string[];
  readonly tokens: number;
}

/** Splits one file into windows of at most `chunkLines` lines and `maxTokens` tokens each. */
export function* fileChunks(file: string, all: readonly string[], maxTokens: number, chunkLines: number): Generator<FileWindow> {
  let i = 0;
  while (i < all.length) {
    const start = i;
    let tokens = estimateTokens(`--- ${file} (lines ${start + 1}-${start + chunkLines})\n`);
    while (i < all.length && i - start < chunkLines) {
      const cost = estimateTokens(`${i + 1}| ${all[i]}\n`);
      if (i > start && tokens + cost > maxTokens) break;
      tokens += cost;
      i++;
    }
    let lines = all.slice(start, i);
    // A single line longer than the whole budget (minified code) is cut rather than skipped.
    if (tokens > maxTokens) lines = [`${(lines[0] ?? '').slice(0, Math.max(0, (maxTokens - 40 - file.length / 4) * 4))} …[line cut]`];
    yield { file, startLine: start + 1, endLine: i, lines };
  }
}

/**
 * Every file in order, whole, packed into batches that each fit `budgetTokens`. Files are read lazily,
 * so a scan that stops early (time or token limit) never reads the rest.
 */
export async function* coverageBatches(repoPath: string, files: readonly string[], budgetTokens: number, chunkLines = 400): AsyncGenerator<CoverageBatch> {
  let windows: FileWindow[] = [];
  let completed: string[] = [];
  let used = 0;
  for (const file of files) {
    const all = await readInsideRepo(repoPath, file).catch(() => null);
    if (!all) continue;
    for (const w of fileChunks(file, all, budgetTokens, chunkLines)) {
      const cost = estimateTokens(renderWindow(w));
      if (windows.length > 0 && used + cost > budgetTokens) {
        yield { windows, completed, tokens: used };
        windows = [];
        completed = [];
        used = 0;
      }
      windows.push(w);
      used += cost;
    }
    completed.push(file);
  }
  if (windows.length > 0) yield { windows, completed, tokens: used };
}

/** The cited lines plus `pad` lines either side, for rereading a finding's evidence. */
export async function windowAround(repoPath: string, file: string, startLine: number, endLine: number, pad = 20): Promise<FileWindow | null> {
  const all = await readInsideRepo(repoPath, file).catch(() => null);
  if (!all) return null;
  const start = Math.max(1, startLine - pad);
  const end = Math.min(all.length, endLine + pad);
  return start <= end ? { file, startLine: start, endLine: end, lines: all.slice(start - 1, end) } : null;
}
