import { TracelyError, type Finding, type RepoRecord, type Run } from '@tracely/shared';
import { fileIdAt } from '../git/changes';
import { redactSecretLines } from '../investigate/secrets';
import { citedCode } from '../investigate/skeptic';
import { estimateTokens, readInsideRepo, renderWindow, type FileWindow } from '../investigate/windows';
import { isOnDisk } from '../repo/connect';
import { loadRepoConfig, scopeFilter } from '../repo/config';
import { reanchorRun } from '../store/reanchor';
import type { SentWindow } from './edits';

const MAX_CODE_TOKENS = 10_000;

export interface FixContext {
  readonly finding: Finding;
  readonly sent: readonly SentWindow[];
  /** Full content of every file that was sent, as read now. */
  readonly contents: ReadonlyMap<string, string>;
}

/**
 * The patch must be built on the code that was analyzed. A clone must still hold those files as they were
 * at that commit; in the user's folder only new commits to them count, since analysis includes local edits.
 */
async function checkAnalysedCommit(run: Run, repo: RepoRecord, files: readonly string[]): Promise<void> {
  const sha = run.provenance?.sha;
  if (!sha || !/^[0-9a-f]{7,64}$/.test(sha)) return;
  const same = async (file: string): Promise<boolean> => (await fileIdAt(repo.path, sha, file)) === (await fileIdAt(repo.path, 'HEAD', file));
  // A commit that is no longer here can't be compared, so it counts as changed.
  const unchanged = await Promise.all(files.map(same)).catch(() => [false]);
  if (unchanged.includes(false)) throw new TracelyError('BAD_REQUEST', 'The code changed since this analysis. Run it again, then draft the fix.');
}

/** The cited functions and their surroundings, minus anything the team config excludes, within the budget. */
async function sendableWindows(repo: RepoRecord, finding: Finding): Promise<FileWindow[]> {
  const inScope = scopeFilter((await loadRepoConfig(repo.path)).config);
  const evidence = finding.evidence.filter((e) => e.type !== 'test' && inScope(e.file));
  if (evidence.length === 0) throw new TracelyError('BAD_REQUEST', 'The cited files are excluded by the repository config or are test output, so there is nothing to send.');
  const windows = (await citedCode(repo, { ...finding, evidence })).filter((w) => inScope(w.file));
  let used = 0;
  return windows.filter((w, i) => (used += estimateTokens(renderWindow(w))) <= MAX_CODE_TOKENS || i === 0);
}

async function readContents(repo: RepoRecord, windows: readonly FileWindow[]): Promise<Map<string, string>> {
  const contents = new Map<string, string>();
  for (const file of new Set(windows.map((w) => w.file))) {
    // readInsideRepo refuses secret files, symlinks and paths that leave the repository.
    const text = (await readInsideRepo(repo.path, file))?.join('\n');
    if (text === undefined) continue;
    if (!text.includes('�')) contents.set(file, text); // not UTF-8: rewriting it would corrupt it
  }
  return contents;
}

export async function fixContext(stored: Run, repo: RepoRecord, findingId: string): Promise<FixContext> {
  if (!(await isOnDisk(repo))) throw new TracelyError('BAD_REQUEST', "The repository isn't on disk. Run the analysis again.");
  const run = await reanchorRun(stored, repo.path);
  const finding = run.findings.find((f) => f.id === findingId);
  if (!finding) throw new TracelyError('BAD_REQUEST', 'Unknown finding.');
  if (finding.outdated) throw new TracelyError('BAD_REQUEST', 'The cited code has changed. Run the analysis again, then draft the fix.');
  const windows = await sendableWindows(repo, finding);
  const contents = await readContents(repo, windows);
  await checkAnalysedCommit(run, repo, [...contents.keys()]);
  const sent = windows.flatMap((w): SentWindow[] => {
    const all = contents.get(w.file)?.split('\n');
    if (!all) return [];
    const original = all.slice(w.startLine - 1, w.endLine);
    // Redacted from the same text the patch is built on, exactly like other model requests.
    return [{ safe: { ...w, lines: redactSecretLines(original).lines }, original }];
  });
  if (sent.length === 0) throw new TracelyError('BAD_REQUEST', "Tracely couldn't read the cited files. Run the analysis again.");
  return { finding, sent, contents };
}
