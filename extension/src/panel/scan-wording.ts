import type { RepoRecord, Run, ScanReport } from '@tracely/shared';

/**
 * A model review of a whole repository or directory. With no symptom and no diff to aim at it usually misses
 * one specific bug (about 4 of 10 in the held-out benchmark), so its results are called leads.
 */
export const isLeadScan = (run: Run): boolean =>
  run.kind === 'scan' && run.provenance !== null && run.scan?.scope !== undefined && run.scan.scope.kind !== 'changed';

export const LEADS_NOTE = 'A broad review misses most specific bugs. Check each lead yourself, and don’t read this as a full list.';

/** What a run's results are called: "3 leads to check", "1 finding", "2 candidate causes". */
export function resultCount(run: Run, n: number): string {
  if (isLeadScan(run)) return `${n} lead${n === 1 ? '' : 's'} to check`;
  if (run.kind === 'scan' || run.kind === 'static') return `${n} finding${n === 1 ? '' : 's'}`;
  return `${n} candidate cause${n === 1 ? '' : 's'}`;
}

export const OUTCOME: Readonly<Record<NonNullable<ScanReport['outcome']>, { readonly text: string; readonly tone: 'muted' | 'notice' }>> = {
  findings: { text: 'Found possible problems.', tone: 'muted' },
  clean: { text: 'Nothing found. The model reviewed every file in scope, but it can miss bugs, so this isn’t proof there are none.', tone: 'muted' },
  partial: { text: "Nothing found, but the review stopped early, so this doesn't mean the code is clean.", tone: 'notice' },
  'rules-only': { text: 'Built-in rules only: no model reviewed the code.', tone: 'muted' },
};

/**
 * The branch a changed-files scan starts with. A clone holds one ref, so comparing it with that same ref
 * finds nothing: only a clone of another branch gets a suggestion. A folder defaults to its uncommitted changes.
 */
export function defaultBase(repo: RepoRecord): string {
  return repo.source === 'clone' && repo.ref !== undefined && repo.ref !== 'main' && repo.ref !== 'master' ? 'main' : '';
}
