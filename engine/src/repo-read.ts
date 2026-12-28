import { TracelyError } from '@tracely/shared';
import { isTrackedLink } from './git/worktree';
import { readText, realpath, stat } from './platform/fs';
import { join } from './platform/path';

/**
 * The real path of a regular file inside the repository, or null. A symlink, a symlinked parent folder
 * leading outside, `..`, and a missing file all give null: repository contents are untrusted.
 */
export async function insideRepo(repoPath: string, file: string): Promise<string | null> {
  const full = join(repoPath, file);
  try {
    if ((await stat(full)).kind !== 'file' || (await isTrackedLink(repoPath, file))) return null;
    const [real, root] = await Promise.all([realpath(full), realpath(repoPath)]);
    return real.startsWith(root.endsWith('/') ? root : `${root}/`) ? real : null;
  } catch (err) {
    return unlessAccessLost(err);
  }
}

/** A folder Chrome stopped letting us read must stop the work, not look like a folder without files. */
function unlessAccessLost(err: unknown): null {
  if (err instanceof TracelyError && err.code === 'FOLDER_ACCESS') throw err;
  return null;
}

/** The text of a file that passes insideRepo, or null. */
export async function readRepoText(repoPath: string, file: string): Promise<string | null> {
  const real = await insideRepo(repoPath, file);
  return real ? readText(real).catch(unlessAccessLost) : null;
}

