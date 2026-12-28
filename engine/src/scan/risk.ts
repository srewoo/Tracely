import { basename, extname } from '../platform/path';
import { countFilesWith } from '../git/grep';
import { countCommits, headTime, recentCommits, type CommitFiles } from '../git/history';
import { searchable } from '../investigate/rank';
import { log } from '../log';
import { readRepoText } from '../repo-read';

/**
 * Cheap, deterministic defect-risk signals per file, so a scan that can't review everything reads the
 * likeliest places first: past fix commits and churn (from git history, when there is any), branching
 * (if/case/loops/&&), and fan-in (how many other files refer to this one). Adapted from Cerebro's
 * function ranking; Tracely ranks files because its review batches are built from them.
 */
const WEIGHTS = { churn: 2, fixes: 3, complexity: 1.5, fanIn: 1 } as const;
const SINCE_DAYS = 180;
const MAX_LOG_COMMITS = 2000;
/** Only shown, and compared with a handful: counting a very long history further tells nothing new. */
const MAX_COUNTED = 20_000;
/** Fan-in costs one search per file, so only the files already ranked highest get it. */
const FAN_IN_TOP = 100;
const FAN_IN_CAP = 20;
const FIX = /\b(fix(es|ed)?|bug|hotfix|regression|patch(ed)?)\b/i;
const BRANCH = /\b(if|elif|else if|case|for|while|catch|except|rescue|when|match)\b|&&|\|\||\?\?|\?(?![.?])/g;
// File names too common to tell who refers to whom.
const GENERIC_STEMS = new Set(['index', 'main', 'mod', 'lib', 'app', 'utils', 'util', 'helpers', 'types', 'constants', 'config', '__init__', 'init', 'common']);

export interface Signals { readonly churn: number; readonly fixes: number; readonly complexity: number; readonly fanIn: number }
export interface RiskRanking {
  readonly scores: ReadonlyMap<string, number>;
  /** False for a shallow clone or a fresh repository: only code signals ranked the files. */
  readonly history: boolean;
  readonly commits: number;
}

export const riskScore = (s: Signals): number =>
  WEIGHTS.churn * Math.log1p(s.churn) + WEIGHTS.fixes * Math.log1p(s.fixes) + WEIGHTS.complexity * Math.log1p(s.complexity) + WEIGHTS.fanIn * Math.log1p(s.fanIn);

/** file → [commits touching it, of which fixes]. */
export function changesPerFile(commits: readonly CommitFiles[]): Map<string, { churn: number; fixes: number }> {
  const out = new Map<string, { churn: number; fixes: number }>();
  for (const { subject, files } of commits) {
    const fix = FIX.test(subject) ? 1 : 0;
    for (const name of new Set(files)) {
      const cur = out.get(name) ?? { churn: 0, fixes: 0 };
      out.set(name, { churn: cur.churn + 1, fixes: cur.fixes + fix });
    }
  }
  return out;
}

export const branchCount = (text: string): number => text.match(BRANCH)?.length ?? 0;

async function history(repoPath: string): Promise<{ commits: number; perFile: Map<string, { churn: number; fixes: number }> }> {
  const commits = await countCommits(repoPath, MAX_COUNTED);
  if (commits < 2) return { commits, perFile: new Map() };
  // The 180 days end at the analyzed commit, not today: a pinned commit or a quiet repository still has a history.
  const since = (await headTime(repoPath)) - SINCE_DAYS * 86_400;
  return { commits, perFile: changesPerFile(await recentCommits(repoPath, MAX_LOG_COMMITS, { since, skipMerges: true })) };
}

async function fanIn(repoPath: string, file: string): Promise<number> {
  const stem = basename(file, extname(file));
  if (stem.length < 3 || GENERIC_STEMS.has(stem.toLowerCase())) return 0;
  return countFilesWith(repoPath, stem, FAN_IN_CAP, { word: true, keep: (f) => f !== file && searchable(f) });
}

export async function riskRanking(repoPath: string, files: readonly string[]): Promise<RiskRanking> {
  const { commits, perFile } = await history(repoPath).catch((err: unknown) => {
    log('warn', 'could not read the history; ranking by code signals only', err);
    return { commits: 0, perFile: new Map<string, { churn: number; fixes: number }>() };
  });
  const partial = new Map<string, Signals>();
  for (const file of files) {
    const text = (await readRepoText(repoPath, file)) ?? '';
    const h = perFile.get(file);
    partial.set(file, { churn: h?.churn ?? 0, fixes: h?.fixes ?? 0, complexity: branchCount(text), fanIn: 0 });
  }
  const top = [...partial].sort((a, b) => riskScore(b[1]) - riskScore(a[1])).slice(0, FAN_IN_TOP);
  for (const [file, s] of top) partial.set(file, { ...s, fanIn: await fanIn(repoPath, file) });
  const scores = new Map([...partial].map(([file, s]) => [file, riskScore(s)]));
  // A depth-1 clone reports one commit; history means more than a handful of commits to learn from.
  return { scores, history: perFile.size > 0 && commits > 5, commits };
}
