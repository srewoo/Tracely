import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { which } from '../exec-env';
import { buildGitArgs, gitEnv } from '../repo/git-args';

/**
 * Every directory git reads settings from for this checkout: .git (a folder, or a file in a worktree or
 * submodule), the directory it points to, and the common directory. Git runs programs named there.
 */
export function gitDirs(root: string): string[] {
  const dotGit = join(root, '.git');
  const bin = which('git');
  if (!bin) return [dotGit];
  const out = spawnSync(bin, buildGitArgs(['rev-parse', '--git-dir', '--git-common-dir']), { cwd: root, env: gitEnv(), encoding: 'utf8' });
  const found = out.status === 0 ? out.stdout.split('\n').filter(Boolean).map((p) => resolve(root, p)) : [];
  return [...new Set([dotGit, ...found])];
}
