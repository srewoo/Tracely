/** Secrets recognised by the name they are assigned to, rather than by their own format. */
export interface LineResult { readonly line: string; readonly count: number }

const KEYWORDS = 'password|passwd|pwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key';
const ANYWHERE = new RegExp(KEYWORDS, 'i');

/** `auth` and `pass` count only as whole words: not in author, authorEmail, or bypass. */
function isCredentialName(name: string): boolean {
  if (ANYWHERE.test(name)) return true;
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
  return words.includes('auth') || words.includes('pass');
}

// A name that holds the secret itself (not its field, header or type), where even an ordinary-looking word is one.
const HOLDS_SECRET = /(?:password|passwd|pwd|passphrase|secret)(?:[_-]?(?:key|value|\d+))?$/i;
// How many of the shapes below are never a secret, whatever the name.
const NEVER_A_SECRET = 4;

// Values that are plainly something else: a template, a URL with no password, a path, a CSS selector,
// a header name, an enum-like or variable name.
const NOT_A_SECRET: readonly RegExp[] = [
  /\$\{|\{\{|^\$[A-Z_]+$|\[REDACTED/,
  /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?![^/\s]*@)/,
  /^\.{0,2}\/[a-z0-9_./{}:-]*$/,
  /^(?:[#.][A-Za-z][A-Za-z_-]*|[a-z]*\[[\w-]+(?:[~|^$*]?=[^\]]*)?\])$/,
  // From here on: a header name, an enum-like word, a constant or variable name.
  /^(?:[Xx](?:-[A-Za-z]+)+|[A-Z][a-z]+(?:-[A-Z][a-z]+)+|[Aa]uthorization)$/,
  /^[a-z]+(?:[_-][a-z]+)+$/,
  /^[A-Z]+(?:_[A-Z0-9]+)+$/,
  /^[a-z]+(?:[A-Z][a-z]+)+$/,
];
function plainlyNotSecret(name: string, value: string): boolean {
  if (value.toLowerCase() === name.toLowerCase()) return true;
  const shapes = HOLDS_SECRET.test(name) ? NOT_A_SECRET.slice(0, NEVER_A_SECRET) : NOT_A_SECRET;
  return shapes.some((re) => re.test(value));
}

// name = "value", name: 'value', name := `value`, with an optional type between the name and the sign. The
// whole name is taken in one piece, and the value only looked ahead at, so each character is read a few times.
const QUOTED = /(?<![\w.-])([\w.-]+)(["']?\]?(?:\s*:\s*[A-Za-z_][\w.|[\]]*|\s+string)?\s*(?::=|=>|=|:)\s*)(?=(["'`])((?:(?!\3)[^\n]){6,})\3)/g;

// A literal used when an environment variable is missing.
const FALLBACKS: readonly RegExp[] = [
  /((?:getenv|Getenv\w{0,20}|environ\.get|env\.get|ENV\.fetch)\(\s*["']([\w.-]+)["']\s*,\s*)(["'`])([^"'`\n]{3,})\3/g,
  /(process\.env(?:\.|\[["'])(\w+)(?:["']\])?\s*(?:\|\||\?\?)\s*)(["'`])([^"'`\n]{3,})\3/g,
];
const SECRET_VARIABLE = /SECRET|TOKEN|PASS|KEY/i;

// client.auth("user", "password") and Python's auth=("user", "password").
const AUTH_CALL = /((?:\.auth\(|\bauth\s{0,4}=\s{0,4}\()\s{0,4}["'][^"'\n]{1,100}["']\s{0,4},\s{0,4}(["']))([^"'\n]{3,})(?=\2)/g;

// Unquoted `KEY=value` and `key: value` lines (.env, shell, properties, YAML, ini). Only a whole line, only
// a name that ends in a credential word, and never a value that reads as code.
const ENDS_AS_CREDENTIAL = new RegExp(`(?:${KEYWORDS}|secret[_-]?key|client-key-data|(?:^|_)pass)$`, 'i');
const UNQUOTED = /^(\s*(?:-\s+)?(?:(?:export|ENV|ARG|set)\s+)?)([\w.-]+)(\s*[:=]\s*)([^\s"'`()<>;|{[&][^\s"'`()<>;|]{5,})(\s+#.*)?(\r?)$/;
const NOT_LITERAL = /^(?:[$%*./~!?-]|\[REDACTED)|:\/\/|\?\.|^(?:true|false|null|nil|none|undefined|string|str|number|boolean|bytes|secretstr|optional|required|\d+(?:\.\d+)?)$/i;
const DOTTED_NAME = /^[A-Za-z_]\w*(?:\??\.[A-Za-z_]\w*)+$/;
const INDEXED = /^[A-Za-z_][\w.]*\[/;

/** Without the punctuation that ends a property or an argument. */
function core(value: string): string {
  let end = value.length;
  while (end > 0 && ',}]&'.includes(value[end - 1] ?? '')) end--;
  return value.slice(0, end);
}

// NAME=value before a command, or among others: `PGPASSWORD=x psql`.
const INLINE_SECRET_NAME = /(?:PASS|PASSWORD|PASSWD|PWD|SECRET|TOKEN|API_?KEY)$/;
const INLINE_ENV = /(?<![\w-])([A-Z][A-Z0-9_]*)=([^\s"'`$;&|()<>{}[\],]{4,})(?=\s+[\w./-]|;)/g;

/** An identifier in code (a variable or a type) rather than the secret itself. */
function readsAsCode(name: string, separator: string, value: string): boolean {
  if (NOT_LITERAL.test(value) || DOTTED_NAME.test(value) || value.toLowerCase() === name.toLowerCase()) return true;
  // NAME=value with no spaces is a settings file, where any word is the value itself.
  if (separator === '=' && (/^[A-Z0-9_]+$/.test(name) || name.includes('.'))) return false;
  if (!/^[A-Za-z_]+$/.test(value)) return false;
  // `password: hashedpassword` names a variable; `password: hunterhunter` in YAML is a value.
  const word = ENDS_AS_CREDENTIAL.exec(name)?.[0].replace(/^_/, '').toLowerCase() ?? '';
  return !(separator.trim() === ':' && /^[a-z]{8,}$/.test(value) && !value.includes(word));
}

function redactUnquoted(line: string): LineResult {
  const m = UNQUOTED.exec(line);
  const [, lead = '', name = '', separator = '', raw = '', comment = '', cr = ''] = m ?? [];
  const value = core(raw);
  if (!m || value.length < 6 || !ENDS_AS_CREDENTIAL.test(name) || INDEXED.test(value) || readsAsCode(name, separator, value)) return { line, count: 0 };
  return { line: `${lead}${name}${separator}[REDACTED]${raw.slice(value.length)}${comment}${cr}`, count: 1 };
}

/** Quoted values assigned to credential names, replaced in one pass over the line. */
function redactQuoted(line: string): LineResult {
  let out = '';
  let done = 0;
  let count = 0;
  for (const m of line.matchAll(QUOTED)) {
    const [whole, name = '', , , value = ''] = m;
    const start = m.index + whole.length + 1;
    // Inside a value already replaced, or not a secret.
    if (start <= done || !isCredentialName(name) || plainlyNotSecret(name, value)) continue;
    out += `${line.slice(done, start)}[REDACTED]`;
    done = start + value.length;
    count += 1;
  }
  return { line: out + line.slice(done), count };
}

export function redactAssignments(line: string): LineResult {
  const quoted = redactQuoted(line);
  let count = quoted.count;
  const hide = (replacement: string): string => { count += 1; return replacement; };
  let out = quoted.line;
  for (const fallback of FALLBACKS) {
    out = out.replace(fallback, (m, lead: string, variable: string, quote: string, value: string) =>
      (!SECRET_VARIABLE.test(variable) || plainlyNotSecret('', value) ? m : hide(`${lead}${quote}[REDACTED]${quote}`)));
  }
  if (out.includes('auth')) out = out.replace(AUTH_CALL, (_m, lead: string) => hide(`${lead}[REDACTED]`));
  out = out.replace(INLINE_ENV, (m, name: string, value: string) =>
    (!INLINE_SECRET_NAME.test(name) || NOT_LITERAL.test(value) ? m : hide(`${name}=[REDACTED]`)));
  const whole = redactUnquoted(out);
  return { line: whole.line, count: count + whole.count };
}
