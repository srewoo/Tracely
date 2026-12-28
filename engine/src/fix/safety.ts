import { TracelyError, type RepoRecord } from '@tracely/shared';
import { isNotFound } from '../fsutil';
import { fileIdAt } from '../git/changes';
import { parsePatch } from '../git/patch';
import { closeRepo } from '../git/repo';
import { changedFiles, isTrackedLink, trackedFiles } from '../git/worktree';
import { paths } from '../paths';
import { realpath, stat } from '../platform/fs';
import { isAbsolute, join } from '../platform/path';
import { checkRepoFolder } from '../repo/connect';

const COPY_HINT = 'Use Copy patch and apply it by hand.';
const refuse = (why: string): TracelyError => new TracelyError('BAD_REQUEST', `${why} ${COPY_HINT}`);

/** The user's own checkout for this repository. Tracely's managed clone is never written to. */
export async function workingCopyOf(repo: RepoRecord): Promise<string> {
  const target = repo.source === 'folder' ? repo.path : repo.localPath;
  if (!target) throw refuse("This repository is Tracely's own clone with no linked working copy, so there is nowhere to apply a fix.");
  const root = await realpath(target).catch(() => null);
  if (!root) throw refuse(`${target} doesn't exist.`);
  const clones = await realpath(paths.clones()).catch(() => paths.clones());
  if ([clones, paths.clones()].some((dir) => root === dir || root.startsWith(`${dir}/`))) throw refuse("That path is inside Tracely's managed clones.");
  // Read again: the folder may have moved to another commit since it was last looked at.
  closeRepo(root);
  return checkRepoFolder(root);
}

/** Relative, outside .git, and resolving (with no symlink on the way) to a regular file inside `root`. */
export async function checkPath(root: string, file: string): Promise<void> {
  const parts = file.split(/[\\/]/);
  if (isAbsolute(file) || parts.some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    throw refuse(`The patch names an unsafe path (${file}).`);
  }
  try {
    const full = join(root, file);
    const link = (await stat(full)).kind !== 'file' || (await isTrackedLink(root, file));
    if (link || (await realpath(full)).toLowerCase() !== full.toLowerCase()) throw refuse(`${file} is a symlink or leads outside the working copy.`);
  } catch (err) {
    if (isNotFound(err)) throw refuse(`${file} doesn't exist in the working copy.`);
    throw err;
  }
}

/** The patch must change exactly the drafted files, as plain content changes. */
export async function checkPatchPaths(root: string, diff: string, files: readonly string[]): Promise<void> {
  let touched: string[];
  try {
    touched = parsePatch(diff).map((p) => p.file);
  } catch {
    throw refuse('The saved patch does more than change the drafted files.');
  }
  for (const file of touched) await checkPath(root, file);
  if (touched.length !== files.length || !files.every((f) => touched.includes(f))) throw refuse('The saved patch does more than change the drafted files.');
}

/** Each target must be tracked, unchanged, and committed exactly as the content the patch was built on. */
export async function checkClean(root: string, base: ReadonlyArray<{ readonly file: string; readonly blob: string }>): Promise<void> {
  const tracked = new Set(await trackedFiles(root));
  for (const { file, blob } of base) {
    if (!tracked.has(file) || (await changedFiles(root, file)).length > 0) throw refuse(`${file} has uncommitted changes.`);
    if ((await fileIdAt(root, 'HEAD', file)) !== blob) throw refuse(`${file} in your working copy differs from the version the patch was built on.`);
  }
}
