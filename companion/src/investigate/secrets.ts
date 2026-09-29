/** Strips likely secrets from code and captured context before anything reaches a model (PRD §8). */

const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g,
];

// name = "value" / name: 'value' where the name looks like a credential.
const ASSIGNMENT = /((?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|auth)[\w-]*["']?\s*[:=]\s*)(["'])([^"'\n]{6,})\2/gi;

const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const KEY_END = /-----END [A-Z ]*PRIVATE KEY-----/;
const KEY_MARK = '[REDACTED PRIVATE KEY]';

export interface Redacted<T> {
  readonly count: number;
  readonly text: T;
}

function redactLine(line: string): { line: string; count: number } {
  let count = 0;
  let out = line;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, () => { count += 1; return '[REDACTED]'; });
  }
  out = out.replace(ASSIGNMENT, (_m, prefix: string, quote: string, value: string) => {
    if (value === '[REDACTED]') return `${prefix}${quote}${value}${quote}`;
    count += 1;
    return `${prefix}${quote}[REDACTED]${quote}`;
  });
  return { line: out, count };
}

export function redactSecretLines(lines: readonly string[]): { lines: string[]; count: number } {
  const out: string[] = [];
  let count = 0;
  let inKey = false;
  for (const line of lines) {
    if (!inKey && KEY_BEGIN.test(line)) { inKey = true; count += 1; }
    if (inKey) {
      out.push(KEY_MARK);
      if (KEY_END.test(line)) inKey = false;
      continue;
    }
    const r = redactLine(line);
    out.push(r.line);
    count += r.count;
  }
  return { lines: out, count };
}

export function redactSecretText(text: string): Redacted<string> & { text: string } {
  const { lines, count } = redactSecretLines(text.split('\n'));
  return { text: lines.join('\n'), count };
}

/** Paths that usually hold secrets; never selected as candidate files. */
export const SECRET_FILE_EXCLUDES: readonly string[] = [
  ':(exclude,glob)**/.env', ':(exclude,glob)**/.env.*', ':(exclude,glob)**/*.pem', ':(exclude,glob)**/*.key',
  ':(exclude,glob)**/id_rsa*', ':(exclude,glob)**/*credentials*.json', ':(exclude,glob)**/secrets.*',
];
