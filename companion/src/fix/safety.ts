import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import { TracelyError, type RepoRecord } from '@tracely/shared';
import { isNotFound } from '../fsutil';
import { runGit } from '../repo/git';
import { paths } from '../paths';

const COPY_HINT = 'Use Copy patch and apply it by hand.';
const refuse = (why: string): TracelyError => new TracelyError('BAD_REQUEST', `${why} ${COPY_HINT}`);
const git = (args: readonly string[], cwd: string): ReturnType<typeof runGit> => runGit(['--literal-pathspecs', ...args], { cwd });

/** The user's own checkout for this repository. Tracely's managed clone is never written to. */
export async function workingCopyOf(repo: RepoRecord): Promise<string> {
  const target = repo.source === 'folder' ? repo.path : repo.localPath;
  if (!target) throw refuse("This repository is Tracely's own clone with no linked working copy, so there is nowhere to apply a fix.");
  const root = await realpath(target).catch(() => null);
  if (!root) throw refuse(`${target} doesn't exist.`);
  const clones = await realpath(paths.clones()).catch(() => paths.clones());
  if (root === clones || root.startsWith(clones + sep)) throw refuse("That path is inside Tracely's managed clones.");
  const top = (await git(['rev-parse', '--show-toplevel'], root)).stdout.trim();
  if ((await realpath(top)) !== root) throw refuse(`${target} isn't the top folder of a Git working copy.`);
  return root;
}

/** Relative, outside .git, and resolving (with no symlink on the way) to a regular file inside `root`. */
export async function checkPath(root: string, file: string): Promise<void> {
  const parts = file.split(/[\\/]/);
  if (isAbsolute(file) || parts.some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    throw refuse(`The patch names an unsafe path (${file}).`);
  }
  try {
    const full = join(root, file);
    const info = await lstat(full);
    if (info.isSymbolicLink() || !info.isFile() || (await realpath(full)).toLowerCase() !== full.toLowerCase()) {
      throw refuse(`${file} is a symlink or leads outside the working copy.`);
    }
  } catch (err) {
    if (isNotFound(err)) throw refuse(`${file} doesn't exist in the working copy.`);
    throw err;
  }
}

/** The paths git itself would touch must be exactly the drafted files, as plain content changes. */
export async function checkPatchPaths(root: string, patchFile: string, files: readonly string[]): Promise<void> {
  const numstat = (await git(['apply', '--numstat', '-z', '--', patchFile], root)).stdout.split('\0').filter(Boolean);
  const touched = numstat.map((row) => row.split('\t').slice(2).join('\t'));
  for (const file of touched) await checkPath(root, file);
  const same = touched.length === files.length && files.every((f) => touched.includes(f));
  const summary = (await git(['apply', '--summary', '--', patchFile], root)).stdout.trim();
  if (!same || summary) throw refuse('The saved patch does more than change the drafted files.');
}

/** Each target must be tracked, unchanged, and committed exactly as the content the patch was built on. */
export async function checkClean(root: string, base: ReadonlyArray<{ readonly file: string; readonly blob: string }>): Promise<void> {
  for (const { file, blob } of base) {
    const status = (await git(['status', '--porcelain', '--untracked-files=all', '--', file], root)).stdout.trim();
    if (status) throw refuse(`${file} has uncommitted changes.`);
    const head = await git(['rev-parse', '--verify', `HEAD:${file}`], root).then((r) => r.stdout.trim()).catch(() => '');
    if (head !== blob) throw refuse(`${file} in your working copy differs from the version the patch was built on.`);
  }
}
