import { readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { runGit } from '../repo/git';
import { EXCLUDES } from '../investigate/rank';

/**
 * Cheap, deterministic defect-risk signals per file, so a scan that can't review everything reads the
 * likeliest places first: past fix commits and churn (from git history, when there is any), branching
 * (if/case/loops/&&), and fan-in (how many other files refer to this one). Adapted from Cerebro's
 * function ranking; Tracely ranks files because its review batches are built from them.
 */
const WEIGHTS = { churn: 2, fixes: 3, complexity: 1.5, fanIn: 1 } as const;
const SINCE_DAYS = 180;
const MAX_LOG_COMMITS = 2000;
/** Fan-in costs one git grep per file, so only the files already ranked highest get it. */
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

/** file → [commits touching it, of which fixes] over the 180 days before the analyzed commit, from one git log. */
export function parseHistory(log: string): Map<string, { churn: number; fixes: number }> {
  const out = new Map<string, { churn: number; fixes: number }>();
  for (const entry of log.split('\0').slice(1)) {
    const [subject = '', ...names] = entry.split('\n');
    const fix = FIX.test(subject) ? 1 : 0;
    for (const name of new Set(names.map((n) => n.trim()).filter(Boolean))) {
      const cur = out.get(name) ?? { churn: 0, fixes: 0 };
      out.set(name, { churn: cur.churn + 1, fixes: cur.fixes + fix });
    }
  }
  return out;
}

export const branchCount = (text: string): number => text.match(BRANCH)?.length ?? 0;

async function history(repoPath: string): Promise<{ commits: number; perFile: Map<string, { churn: number; fixes: number }> }> {
  const count = await runGit(['rev-list', '--count', 'HEAD'], { cwd: repoPath }).catch(() => null);
  const commits = Number(count?.stdout.trim() ?? 0) || 0;
  if (commits < 2) return { commits, perFile: new Map() };
  // The 180 days end at the analyzed commit, not today: a pinned commit or a quiet repository still has a history.
  const head = Number((await runGit(['log', '-1', '--format=%ct', 'HEAD'], { cwd: repoPath }).catch(() => null))?.stdout.trim() ?? 0) || Math.floor(Date.now() / 1000);
  const since = head - SINCE_DAYS * 86_400;
  const log = await runGit(['-c', 'core.quotePath=false', 'log', `-n${MAX_LOG_COMMITS}`, `--since=@${since}`, '--no-merges', '--name-only', '--format=%x00%s', 'HEAD'], { cwd: repoPath, timeoutMs: 60_000 })
    .catch(() => null);
  return { commits, perFile: parseHistory(log?.stdout ?? '') };
}

async function fanIn(repoPath: string, file: string): Promise<number> {
  const stem = basename(file, extname(file));
  if (stem.length < 3 || GENERIC_STEMS.has(stem.toLowerCase())) return 0;
  const { stdout } = await runGit(['grep', '-l', '-w', '-F', '-e', stem, '--', '.', `:(exclude,literal)${file}`, ...EXCLUDES], { cwd: repoPath, okCodes: [1] })
    .catch(() => ({ stdout: '' }));
  return Math.min(FAN_IN_CAP, stdout.split('\n').filter(Boolean).length);
}

export async function riskRanking(repoPath: string, files: readonly string[]): Promise<RiskRanking> {
  const { commits, perFile } = await history(repoPath);
  const partial = new Map<string, Signals>();
  for (const file of files) {
    const text = await readFile(join(repoPath, file), 'utf8').catch(() => '');
    const h = perFile.get(file);
    partial.set(file, { churn: h?.churn ?? 0, fixes: h?.fixes ?? 0, complexity: branchCount(text), fanIn: 0 });
  }
  const top = [...partial].sort((a, b) => riskScore(b[1]) - riskScore(a[1])).slice(0, FAN_IN_TOP);
  for (const [file, s] of top) partial.set(file, { ...s, fanIn: await fanIn(repoPath, file) });
  const scores = new Map([...partial].map(([file, s]) => [file, riskScore(s)]));
  // A depth-1 clone reports one commit; history means more than a handful of commits to learn from.
  return { scores, history: perFile.size > 0 && commits > 5, commits };
}
