import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '../repo/git';
import { languageOf, type Lang } from './parser';

export interface SourceFile {
  readonly path: string;
  readonly lang: Lang;
  readonly text: string;
}

export const MAX_FILES = 4000;
const MAX_BYTES = 400_000;
const SKIP = /(^|\/)(node_modules|dist|build|vendor|\.git|coverage|\.next|target|__pycache__|\.venv|venv|obj)\//;
const GENERATED = /(\.min\.(js|css)|\.d\.ts|\.pb\.go|_pb2\.py|\.generated\.|\.Designer\.cs|\.g\.cs)$/;

/** Tracked (and, for folders, untracked-but-not-ignored) source files in a supported language. */
export async function listSourceFiles(repoPath: string): Promise<{ files: string[]; truncated: boolean }> {
  const { stdout } = await runGit(['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: repoPath });
  const all = stdout.split('\n').filter((f) => f && languageOf(f) && !SKIP.test(f) && !GENERATED.test(f));
  return { files: all.slice(0, MAX_FILES), truncated: all.length > MAX_FILES };
}

/** Reads a file, skipping symlinks and very large files. */
export async function readSource(repoPath: string, path: string): Promise<SourceFile | null> {
  const lang = languageOf(path);
  if (!lang) return null;
  const full = join(repoPath, path);
  const info = await lstat(full).catch(() => null);
  if (!info || info.isSymbolicLink() || !info.isFile() || info.size > MAX_BYTES) return null;
  return { path, lang, text: await readFile(full, 'utf8') };
}
