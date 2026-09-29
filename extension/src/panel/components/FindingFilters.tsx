import type { Confidence, Finding, ReviewStatus, Severity } from '@tracely/shared';

export interface Filter {
  readonly severity: 'all' | Severity;
  readonly confidence: 'all' | Confidence;
  readonly language: string;
  readonly status: 'all' | ReviewStatus;
  readonly query: string;
  readonly showSuppressed: boolean;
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

export const languagesIn = (findings: readonly Finding[]): string[] => [...new Set(findings.flatMap(languagesOf))].sort();

export function filterFindings(findings: readonly Finding[], f: Filter): { visible: Finding[]; suppressed: number } {
  const q = f.query.trim().toLowerCase();
  const matches = (x: Finding): boolean =>
    (f.severity === 'all' || x.severity === f.severity)
    && (f.confidence === 'all' || x.confidence === f.confidence)
    && (f.language === 'all' || languagesOf(x).includes(f.language))
    && (f.status === 'all' || (x.review?.status ?? 'open') === f.status)
    && (!q || [x.title, x.flow.name, ...x.evidence.map((e) => e.file)].some((s) => s.toLowerCase().includes(q)));
  const candidates = findings.filter(matches);
  return {
    visible: candidates.filter((x) => f.showSuppressed || !x.suppressed),
    suppressed: candidates.filter((x) => x.suppressed).length,
  };
}

const small = { width: 'auto', minHeight: '28px', padding: '0 6px', fontSize: '12px' } as const;

const title = (s: string): string => `${s[0]?.toUpperCase() ?? ''}${s.slice(1)}`;

export function FindingFilters({ value, onChange, languages }: {
  readonly value: Filter; readonly onChange: (f: Filter) => void; readonly languages: readonly string[];
}) {
  return (
    <div class="filters" role="search">
      <input class="input" style={{ minHeight: '28px', fontSize: '12px' }} placeholder="Filter by title, flow, or file" aria-label="Filter findings"
        value={value.query} onInput={(e) => onChange({ ...value, query: e.currentTarget.value })} />
      <select class="input" style={small} aria-label="Severity" value={value.severity}
        onChange={(e) => onChange({ ...value, severity: e.currentTarget.value as Filter['severity'] })}>
        <option value="all">Any severity</option>
        {(['critical', 'high', 'medium', 'low'] as const).map((s) => <option key={s} value={s}>{title(s)}</option>)}
      </select>
      <select class="input" style={small} aria-label="Confidence" value={value.confidence}
        onChange={(e) => onChange({ ...value, confidence: e.currentTarget.value as Filter['confidence'] })}>
        <option value="all">Any confidence</option>
        {(['high', 'medium', 'low'] as const).map((c) => <option key={c} value={c}>{title(c)}</option>)}
      </select>
      <select class="input" style={small} aria-label="Status" value={value.status}
        onChange={(e) => onChange({ ...value, status: e.currentTarget.value as Filter['status'] })}>
        <option value="all">Any status</option>
        {(['open', 'investigating', 'fixed', 'dismissed', 'needs-review'] as const).map((s) => <option key={s} value={s}>{s.replace('-', ' ')}</option>)}
      </select>
      {languages.length > 1 && (
        <select class="input" style={small} aria-label="Language" value={value.language}
          onChange={(e) => onChange({ ...value, language: e.currentTarget.value })}>
          <option value="all">Any language</option>
          {languages.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      )}
    </div>
  );
}
