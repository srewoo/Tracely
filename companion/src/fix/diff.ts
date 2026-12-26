import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { TracelyError } from '@tracely/shared';
import { runGit } from '../repo/git';

export interface FileChange {
  readonly file: string;
  /** Content the excerpts came from; the patch is built on exactly this. */
  readonly before: string;
  readonly after: string;
}

export interface BuiltDiff {
  readonly diff: string;
  readonly base: ReadonlyArray<{ readonly file: string; readonly blob: string }>;
}

async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'tracely-fix-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function diffOne(dir: string, repoPath: string, change: FileChange): Promise<{ patch: string; blob: string }> {
  const [a, b] = [join('a', change.file), join('b', change.file)];
  await mkdir(dirname(join(dir, a)), { recursive: true });
  await mkdir(dirname(join(dir, b)), { recursive: true });
  // Both sides start as copies of the real file, so they share its mode and no mode change shows.
  for (const [side, content] of [[a, change.before], [b, change.after]] as const) {
    await copyFile(join(repoPath, change.file), join(dir, side));
    await writeFile(join(dir, side), content);
  }
  // Written to a file by git: decoding stdout in chunks could split a multi-byte character.
  const out = join(dir, 'out.patch');
  await runGit(['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-prefix', '--no-color', '--no-ext-diff', '--no-textconv', `--output=${out}`, '--', a, b], { cwd: dir, okCodes: [1] });
  const blob = (await runGit(['hash-object', `--path=${change.file}`, '--', join(dir, a)], { cwd: repoPath })).stdout.trim();
  return { patch: await readFile(out, 'utf8'), blob };
}

/** A unified diff (a/ and b/ prefixes) of the changed files, plus the blob id of each file's old content. */
export async function buildDiff(repoPath: string, changes: readonly FileChange[]): Promise<BuiltDiff> {
  const parts: string[] = [];
  const base: Array<{ file: string; blob: string }> = [];
  for (const change of changes) {
    if (change.before === change.after) continue;
    const { patch, blob } = await withTempDir((dir) => diffOne(dir, repoPath, change));
    parts.push(patch);
    base.push({ file: change.file, blob });
  }
  if (parts.length === 0) throw new TracelyError('MODEL_OUTPUT_INVALID', "The model's fix changes nothing.");
  return { diff: parts.join(''), base };
}

/** Runs `work` with the patch in a private temp file. */
export function withPatchFile<T>(diff: string, work: (patchFile: string) => Promise<T>): Promise<T> {
  return withTempDir(async (dir) => {
    const file = join(dir, 'fix.patch');
    await writeFile(file, diff, { mode: 0o600 });
    return work(file);
  });
}

export async function checkApplies(repoPath: string, patchFile: string): Promise<void> {
  try {
    await runGit(['apply', '--check', '--whitespace=nowarn', '--', patchFile], { cwd: repoPath });
  } catch {
    throw new TracelyError('BAD_REQUEST', 'The patch does not apply to these files any more. Draft the fix again.');
  }
}
