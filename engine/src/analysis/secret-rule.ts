import { TOKEN_PATTERNS } from '../investigate/secrets';
import type { SourceFile } from './files';
import type { StaticIssue } from './rules';

/**
 * Hard-coded credentials, reported as findings. Stricter than the redaction that runs before code reaches a
 * model: redaction may over-match (hiding `AUTH_ID = "auth_id"` costs nothing), a finding may not. On nine real
 * services the redaction pattern flagged 27 lines as credentials and every one was a constant name, header
 * name, or placeholder.
 */
const NAMED = /(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret)[\w-]*["']?\s*[:=]\s*(["'`])([^"'`\n]+)\1/gi;
const PLACEHOLDER = /(dummy|example|sample|test|fake|mock|changeme|change[_-]?me|placeholder|your[_-]|xxx|redacted|\*\*\*|<[^>]*>|\$\{|\{\{|%[sd]|\$[A-Z_])/i;
const COMMENT = /^\s*(\/\/|#|\*|\/\*|--)/;
const FIXTURE_PATH = /(^|\/)(test|tests|spec|__tests__|fixtures?|examples?|samples?|demos?|mocks?|testdata|testsupport)\//i;

/** A value a person would call a secret: long, no spaces, letters and digits mixed, not a name or URL. */
export function looksLikeSecret(value: string): boolean {
  if (value.length < 12 || /\s/.test(value) || PLACEHOLDER.test(value)) return false;
  if (/^[a-z]+:\/\//i.test(value) || /^[A-Z0-9_]+$/.test(value) || /^[a-z][a-z0-9_.-]*$/.test(value)) return false;
  return /[A-Za-z]/.test(value) && /\d/.test(value);
}

const knownTokenFormat = (line: string): boolean => TOKEN_PATTERNS.some((p) => new RegExp(p.source).test(line));

function secretOnLine(line: string): boolean {
  if (COMMENT.test(line)) return false;
  if (knownTokenFormat(line)) return true;
  return [...line.matchAll(NAMED)].some((m) => looksLikeSecret(m[2] ?? ''));
}

export function secretIssues(file: SourceFile): StaticIssue[] {
  // Demo apps and fixtures use placeholder secrets on purpose ("keyboard cat"); real code is what matters.
  if (FIXTURE_PATH.test(file.path)) return [];
  return file.text.split('\n').flatMap((line, i) => (secretOnLine(line) ? [{
    rule: 'hard-coded-secret', title: 'Credential appears to be hard-coded', severity: 'high' as const, category: 'security' as const,
    summary: 'A value that looks like a password, token, or API key is written directly in source code, where anyone with the code can read it.',
    trigger: 'Whenever this code is shared, logged, or committed', file: file.path, line: i + 1, endLine: i + 1,
    verify: 'Check whether this value is a real credential and whether it is still valid.', fix: 'Move it to an environment variable or secret store, then rotate it.',
  }] : []));
}
