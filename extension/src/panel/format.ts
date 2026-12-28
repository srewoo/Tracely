export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export const sha7 = (sha: string | null | undefined): string => (sha ? sha.slice(0, 7) : '—');
export const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The kind of problem, for findings that are not plain code bugs. */
export const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  bug: 'Bug', security: 'Security', dependency: 'Dependency', infra: 'Config & infra', performance: 'Performance', contract: 'Contract',
};

/** How a finding is backed, in the words shown on cards and in details. */
export function evidenceLabel(f: { readonly runtimeEvidence?: string | undefined; readonly doubleChecked?: boolean | undefined; readonly disputed?: string | undefined; readonly evidence: ReadonlyArray<{ readonly type: string }> }): string {
  if (f.evidence.some((e) => e.type === 'test')) return 'Test-verified · a related test fails';
  if (f.runtimeEvidence) return 'Runtime-observed · matches a captured error';
  if (f.evidence.every((e) => e.type === 'static')) return 'Static rule · no model involved';
  if (f.disputed) return 'Model-inferred · Disputed by a second review';
  return f.doubleChecked ? 'Model-inferred · Checked twice' : 'Model-inferred · Unverified';
}

/** "A second review kept 2 of 5 and dropped 3." */
export function verificationText(v: { readonly checked: number; readonly confirmed: number; readonly rejected: number }): string {
  if (v.checked === 0) return 'The second review could not check these findings.';
  return `A second review confirmed ${v.confirmed} and dropped ${v.rejected} as not supported by the code.`;
}

const STOPPED: Readonly<Record<string, string>> = { time: 'stopped at the time limit', tokens: 'stopped at the token limit', error: 'stopped after a model error', cancelled: 'cancelled; showing what was reviewed' };

/** "412 of 412 files in 6 requests · all read a second time" or "120 of 412 files in 3 requests · stopped at the token limit". */
export function coverageText(c: { readonly files: number; readonly of: number; readonly batches: number; readonly failedBatches?: number | undefined; readonly stoppedBy?: string | undefined; readonly traced?: number | undefined }): string {
  const failed = c.failedBatches ? ` · ${c.failedBatches} request${c.failedBatches === 1 ? '' : 's'} failed and skipped` : '';
  const base = `${c.files.toLocaleString()} of ${c.of.toLocaleString()} files in ${c.batches} request${c.batches === 1 ? '' : 's'}${c.traced ? ` · ${c.traced === c.files ? 'all' : c.traced.toLocaleString()} read a second time` : ''}${failed}`;
  return c.stoppedBy ? `${base} · ${STOPPED[c.stoppedBy] ?? 'stopped early'}` : base;
}
