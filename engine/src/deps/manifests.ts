import { basename } from '../platform/path';
import { allFiles } from '../git/worktree';
import { MANIFEST_NAME } from './lockfiles';

const SKIPPED_DIRS = new Set(['node_modules', 'vendor', 'third_party', '.venv', 'venv', 'site-packages', 'bower_components', '.git']);

export const isSkippedPath = (f: string): boolean => f.split('/').some((seg) => SKIPPED_DIRS.has(seg));

/** Tracked and untracked-but-not-ignored manifests and lockfiles in scope, repository-relative and sorted. */
export async function discoverManifests(repoPath: string, inScope: (file: string) => boolean): Promise<string[]> {
  const files = (await allFiles(repoPath)).filter((f) => MANIFEST_NAME.test(basename(f)));
  return [...new Set(files)]
    .filter((f) => !isSkippedPath(f) && inScope(f))
    .sort();
}
