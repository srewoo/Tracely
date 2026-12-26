import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

/**
 * The real path of a regular file inside the repository, or null. A symlink, a symlinked parent folder
 * leading outside, `..`, and a missing file all give null: repository contents are untrusted.
 */
export async function insideRepo(repoPath: string, file: string): Promise<string | null> {
  const full = resolve(repoPath, file);
  try {
    if (!(await lstat(full)).isFile()) return null;
    const [real, root] = await Promise.all([realpath(full), realpath(repoPath)]);
    return real.startsWith(root.endsWith(sep) ? root : root + sep) ? real : null;
  } catch {
    return null;
  }
}

/** The text of a file that passes insideRepo, or null. */
export async function readRepoText(repoPath: string, file: string): Promise<string | null> {
  const real = await insideRepo(repoPath, file);
  return real ? readFile(real, 'utf8').catch(() => null) : null;
}

