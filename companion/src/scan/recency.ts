import { runGit } from '../repo/git';

const RECENT_COMMITS = 50;

/**
 * How recently each file changed: uncommitted edits score highest, then files in recent commits
 * (newest first). Bugs cluster in fresh changes, so the model review reads those first.
 * A depth-1 clone has no history to go on, so only uncommitted edits count there.
 */
export async function recencyScores(repoPath: string): Promise<Map<string, number>> {
  const scores = new Map<string, number>();
  const bump = (file: string, score: number): void => { if (file && score > (scores.get(file) ?? 0)) scores.set(file, score); };
  const status = await runGit(['status', '--porcelain', '--no-renames'], { cwd: repoPath }).catch(() => null);
  for (const line of status?.stdout.split('\n') ?? []) bump(line.slice(3).trim(), 6);
  const count = await runGit(['rev-list', '--count', 'HEAD'], { cwd: repoPath }).catch(() => null);
  if (!count || Number(count.stdout.trim()) < 2) return scores;
  const log = await runGit(['log', `-n${RECENT_COMMITS}`, '--name-only', '--format=%x00', 'HEAD'], { cwd: repoPath }).catch(() => null);
  const commits = log?.stdout.split('\0').slice(1) ?? [];
  commits.forEach((files, i) => {
    // 4 for the newest commits, fading to 1 by the fiftieth.
    const score = 1 + 3 * (1 - i / RECENT_COMMITS);
    for (const file of files.split('\n')) bump(file.trim(), score);
  });
  return scores;
}
