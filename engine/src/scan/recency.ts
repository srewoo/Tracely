import { recentCommits } from '../git/history';
import { changedFiles, newFiles } from '../git/worktree';
import { log } from '../log';

const RECENT_COMMITS = 50;

/**
 * How recently each file changed: uncommitted edits score highest, then files in recent commits
 * (newest first). Bugs cluster in fresh changes, so the model review reads those first.
 * A depth-1 clone has no history to go on, so only uncommitted edits count there.
 */
export async function recencyScores(repoPath: string): Promise<Map<string, number>> {
  const scores = new Map<string, number>();
  const bump = (file: string, score: number): void => { if (score > (scores.get(file) ?? 0)) scores.set(file, score); };
  try {
    for (const { path } of await changedFiles(repoPath)) bump(path, 6);
    for (const path of await newFiles(repoPath)) bump(path, 6);
    const commits = await recentCommits(repoPath, RECENT_COMMITS);
    if (commits.length < 2) return scores;
    // 4 for the newest commits, fading to 1 by the fiftieth.
    commits.forEach(({ files }, i) => { for (const file of files) bump(file, 1 + 3 * (1 - i / RECENT_COMMITS)); });
  } catch (err) {
    log('warn', 'could not read what changed recently; ranking without it', err);
  }
  return scores;
}
