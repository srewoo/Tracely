/** Strips likely secrets from code and captured context before anything reaches a model. */
import { redactAssignments } from './secrets-assign';

// Formats that are secrets wherever they appear. The log redaction uses this list too.
export const TOKEN_PATTERNS: readonly RegExp[] = [
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bhf_[A-Za-z0-9]{30,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bgl(?:pat|dt|rt|ptt|oas|cbt|ft|imt|soat)-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9_/-]{8,}/g,
  /\b(?:[srk]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35,}/g,
  /\bGOCSPX-[A-Za-z0-9_-]{20,}/g,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bnpm_[A-Za-z0-9]{36,}\b/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\bSK[0-9a-fA-F]{32}\b/g,
  /(?<=\b(?:AccountKey|SharedAccessKey)=)[A-Za-z0-9+/]{20,}={0,2}/g,
  // Authorization headers, and any bearer value long and mixed enough to be a token.
  /(?<=\bAuthorization["']?\s{0,16}[:=]\s{0,16}["']?(?:Bearer|Basic|token)\s{1,16})[A-Za-z0-9._~+/=-]{12,}/gi,
  /(?<=\bBearer\s{1,16})(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}/g,
  // The user and password of a URL (the password may hold @), unless filled in at run time.
  /(?<=\b[a-z][a-z0-9+.-]{1,30}:\/\/)[^\s:/@'"`<>?#]*:(?!\$\{|\{|<|\$[A-Za-z_])[^\s/'"`<>?#]+(?=@)/gi,
  // .npmrc credentials.
  /(?<=(?:^|:)_(?:authToken|auth|password)\s{0,4}=\s{0,4})[^\s"'$[]{4,}/g,
  // A password in a connection string or query: ADO.NET, JDBC, signed URLs.
  /(?<=[;&?](?:password|pwd|passwd|secret|client_secret|token|access_token|api_?key|sig)=)[^;&\s"'`$<{}()+[\]]{3,}/gi,
  /(?<=<(?:password|passwd|secret|token|passphrase|apiKey)>)[^<$\s{*[]{3,}(?=<\/)/gi,
];

// Looked for only on lines that mention curl: the lookbehind is costly elsewhere.
const CURL_PASSWORD = /(?<=\bcurl\b[^\n]{0,300}\s(?:-u|--user)(?:\s+|=)["']?[^\s:"']{1,100}:)[^\s"'$<{[]{3,}/g;

const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_MARK = '[REDACTED PRIVATE KEY]';

export interface Redacted<T> {
  readonly count: number;
  readonly text: T;
}

function redactLine(line: string): { line: string; count: number } {
  let count = 0;
  let out = line;
  for (const pattern of line.includes('curl') ? [...TOKEN_PATTERNS, CURL_PASSWORD] : TOKEN_PATTERNS) {
    out = out.replace(pattern, () => { count += 1; return '[REDACTED]'; });
  }
  const assigned = redactAssignments(out);
  return { line: assigned.line, count: count + assigned.count };
}

// What a line inside a key block can look like, once quotes, comment marks and joins around it are gone.
const PEM_BODY = /^(?:[A-Za-z0-9+/]+={0,2}|=[A-Za-z0-9+/]{4}|(?:Proc-Type|DEK-Info|Version|Comment|Charset|MessageID|Hash):.*)?$/;
// A long base64 run is key material however it is wrapped, e.g. `key += "MIIE..."`.
const PEM_RUN = /[A-Za-z0-9+/]{40}/;

function insideKey(line: string): boolean {
  if (PEM_RUN.test(line)) return true;
  const bare = line.replace(/\\[rn]/g, '').replace(/^[\s"'`+*#>|.,-]+/, '');
  let end = bare.length;
  while (end > 0 && ' \t\r"\'`+,;).\\'.includes(bare[end - 1] ?? '')) end--;
  return PEM_BODY.test(bare.slice(0, end));
}

export function redactSecretLines(lines: readonly string[]): { lines: string[]; count: number } {
  const out: string[] = [];
  let count = 0;
  let inKey = false;
  for (const line of lines) {
    const begins = !inKey && KEY_BEGIN.test(line);
    // A marker with no key after it (a comment, a string being matched) must not swallow the rest of the file.
    if (inKey && !KEY_END.test(line) && !insideKey(line)) inKey = false;
    if (begins) { inKey = true; count += 1; }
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

// File names that usually hold secrets. Such files are never selected, read for a model, or quoted.
const SECRET_GLOBS = [
  '.env', '.env.*', '*.pem', '*.key', 'id_rsa*', '*credentials*.json', 'secrets.*', '.npmrc', '.pypirc', '.netrc', '_netrc',
  '.git-credentials', 'kubeconfig*', '*.kubeconfig', 'id_ed25519*', 'id_ecdsa*', '*.p12', '*.pfx',
];

export const SECRET_FILE_EXCLUDES: readonly string[] = [...SECRET_GLOBS, '.kube/**'].map((g) => `:(exclude,glob)**/${g}`);

const SECRET_NAME = new RegExp(`^(?:${SECRET_GLOBS.map((g) => g.replace(/[.]/g, '\\.').replace(/\*/g, '.*')).join('|')})$`, 'i');

export function isSecretFile(path: string): boolean {
  const parts = path.split(/[\\/]/);
  return parts.includes('.kube') || SECRET_NAME.test(parts[parts.length - 1] ?? '');
}
