import type { Confidence, Finding, FindingCategory, ReviewStatus, Severity } from '@tracely/shared';
import { CATEGORY_LABEL } from '../format';

export interface Filter {
  readonly severity: 'all' | Severity;
  readonly confidence: 'all' | Confidence;
  readonly language: string;
  readonly status: 'all' | ReviewStatus;
  readonly query: string;
  readonly showSuppressed: boolean;
  /** Show scan findings the second review could not confirm. */
  readonly showUnconfirmed?: boolean;
  /** Kind of problem; findings without one are code bugs. */
  readonly category?: 'all' | FindingCategory;
}

export const NO_FILTER: Filter = { severity: 'all', confidence: 'all', language: 'all', status: 'all', query: '', showSuppressed: false };

// Same languages the companion parses; any other file counts as "Other".
const LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', tsx: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', java: 'Java', go: 'Go', rb: 'Ruby', cs: 'C#', php: 'PHP', rs: 'Rust',
};

export const languageOf = (file: string): string => LANGUAGES[file.split('.').pop()?.toLowerCase() ?? ''] ?? 'Other';

/** Languages of a finding's evidence files; a finding matches if any of them does. */
const languagesOf = (x: Finding): string[] => x.evidence.map((e) => languageOf(e.file));

const categoryOf = (x: Finding): FindingCategory => x.category ?? 'bug';
export const categoriesIn = (findings: readonly Finding[]): FindingCategory[] => [...new Set(findings.map(categoryOf))].sort();

export const languagesIn = (findings: readonly Finding[]): string[] => [...new Set(findings.flatMap(languagesOf))].sort();

export function filterFindings(findings: readonly Finding[], f: Filter): { visible: Finding[]; suppressed: number; unconfirmed: number } {
  const q = f.query.trim().toLowerCase();
  const matches = (x: Finding): boolean =>
    (f.severity === 'all' || x.severity === f.severity)
    && (f.confidence === 'all' || x.confidence === f.confidence)
    && (f.category === undefined || f.category === 'all' || categoryOf(x) === f.category)
    && (f.language === 'all' || languagesOf(x).includes(f.language))
    && (f.status === 'all' || (x.review?.status ?? 'open') === f.status)
    && (!q || [x.title, x.flow.name, ...x.evidence.map((e) => e.file)].some((s) => s.toLowerCase().includes(q)));
  const candidates = findings.filter(matches);
  return {
    visible: candidates.filter((x) => (f.showSuppressed || !x.suppressed) && (f.showUnconfirmed === true || !x.unconfirmed || x.suppressed)),
    suppressed: candidates.filter((x) => x.suppressed).length,
    unconfirmed: candidates.filter((x) => x.unconfirmed && !x.suppressed).length,
  };
}

const title = (s: string): string => `${s[0]?.toUpperCase() ?? ''}${s.slice(1)}`;

/** The filters people reach for most stay in view; the rest sit behind "More filters", which says how many are on. */
export function FindingFilters({ value, onChange, languages, categories = [] }: {
  readonly value: Filter; readonly onChange: (f: Filter) => void; readonly languages: readonly string[]; readonly categories?: readonly FindingCategory[];
}) {
  const moreOn = [value.confidence !== 'all', value.status !== 'all', value.language !== 'all'].filter(Boolean).length;
  return (
    <div class="filters" role="search">
      <input class="input filter-query" placeholder="Filter by title, flow, or file   /" aria-label="Filter findings" aria-keyshortcuts="/" data-filter-input
        value={value.query} onInput={(e) => onChange({ ...value, query: e.currentTarget.value })} />
      <select class="input" aria-label="Severity" value={value.severity}
        onChange={(e) => onChange({ ...value, severity: e.currentTarget.value as Filter['severity'] })}>
        <option value="all">Any severity</option>
        {(['critical', 'high', 'medium', 'low'] as const).map((s) => <option key={s} value={s}>{title(s)}</option>)}
      </select>
      {categories.length > 1 && (
        <select class="input" aria-label="Kind" value={value.category ?? 'all'}
          onChange={(e) => onChange({ ...value, category: e.currentTarget.value as Filter['category'] })}>
          <option value="all">Any kind</option>
          {categories.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
      )}
      <details class="more-filters" open={moreOn > 0}>
        <summary class="small muted">More filters{moreOn > 0 ? ` (${moreOn} on)` : ''}</summary>
        <div class="filters">
          <select class="input" aria-label="Confidence" value={value.confidence}
            onChange={(e) => onChange({ ...value, confidence: e.currentTarget.value as Filter['confidence'] })}>
            <option value="all">Any confidence</option>
            {(['high', 'medium', 'low'] as const).map((c) => <option key={c} value={c}>{title(c)}</option>)}
          </select>
          <select class="input" aria-label="Status" value={value.status}
            onChange={(e) => onChange({ ...value, status: e.currentTarget.value as Filter['status'] })}>
            <option value="all">Any status</option>
            {(['open', 'investigating', 'fixed', 'dismissed', 'needs-review'] as const).map((s) => <option key={s} value={s}>{title(s.replace('-', ' '))}</option>)}
          </select>
          {languages.length > 1 && (
            <select class="input" aria-label="Language" value={value.language}
              onChange={(e) => onChange({ ...value, language: e.currentTarget.value })}>
              <option value="all">Any language</option>
              {languages.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          )}
        </div>
      </details>
    </div>
  );
}
