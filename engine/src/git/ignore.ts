/** `.gitignore` rules. Later rules win over earlier ones, and a deeper folder's file over its parent's. */
interface Rule {
  readonly match: RegExp;
  readonly negated: boolean;
  readonly dirOnly: boolean;
}

export interface IgnoreFile {
  /** Folder the file is in, with a trailing slash, or '' for the top. */
  readonly base: string;
  readonly rules: readonly Rule[];
}

const literal = (c: string): string => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** A `[...]` set starting at `start`, or null when it never closes. */
function charSet(glob: string, start: number): { source: string; next: number } | null {
  let at = start + 1;
  const negated = glob[at] === '!' || glob[at] === '^';
  if (negated) at++;
  let body = '';
  for (let first = true; at < glob.length; first = false) {
    const c = glob[at] ?? '';
    if (c === ']' && !first) return { source: `(?!/)[${negated ? '^' : ''}${body}]`, next: at + 1 };
    const named = /^\[:([a-z]+):\]/.exec(glob.slice(at));
    if (named) {
      body += { alpha: 'A-Za-z', digit: '0-9', alnum: 'A-Za-z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', xdigit: '0-9A-Fa-f', punct: '!-\\/:-@\\[-`{-~' }[named[1] ?? ''] ?? '';
      at += named[0].length;
    } else if (c === '\\') {
      body += literal(glob[at + 1] ?? '');
      at += 2;
    } else {
      body += c === '-' ? '-' : c.replace(/[\\\]^[]/g, '\\$&');
      at++;
    }
  }
  return null;
}

export function globSource(glob: string): string {
  let out = '';
  for (let at = 0; at < glob.length;) {
    const c = glob[at] ?? '';
    const boundary = at === 0 || glob[at - 1] === '/';
    if (boundary && glob.startsWith('**/', at)) { out += '(?:.*/)?'; at += 3; }
    else if (boundary && glob.slice(at) === '**') { out += '.+'; at += 2; }
    else if (c === '*') { out += '[^/]*'; while (glob[at] === '*') at++; }
    else if (c === '?') { out += '[^/]'; at++; }
    else if (c === '[') {
      const set = charSet(glob, at);
      out += set?.source ?? '\\[';
      at = set?.next ?? at + 1;
    } else if (c === '\\') { out += literal(glob[at + 1] ?? ''); at += 2; }
    else { out += literal(c); at++; }
  }
  return out;
}

function parseRule(raw: string, ignoreCase: boolean): Rule | null {
  let line = raw.replace(/\r$/, '');
  // Trailing spaces don't count unless they are escaped.
  while (line.endsWith(' ') && !line.endsWith('\\ ')) line = line.slice(0, -1);
  if (!line || line.startsWith('#')) return null;
  const negated = line.startsWith('!');
  if (negated) line = line.slice(1);
  const dirOnly = line.endsWith('/');
  if (dirOnly) line = line.slice(0, -1);
  if (!line) return null;
  const anchored = line.includes('/');
  const source = globSource(line.replace(/^\//, ''));
  return { match: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}$`, ignoreCase ? 'is' : 's'), negated, dirOnly };
}

export function parseIgnore(base: string, content: string, ignoreCase: boolean): IgnoreFile {
  return { base, rules: content.replace(/^\uFEFF/, '').split('\n').map((l) => parseRule(l, ignoreCase)).filter((r): r is Rule => r !== null) };
}

/** `files` runs from the lowest priority to the highest: .git/info/exclude, then the top folder's, down to this one's. */
export function isIgnored(files: readonly IgnoreFile[], path: string, directory: boolean): boolean {
  for (let n = files.length - 1; n >= 0; n--) {
    const file = files[n];
    if (!file) continue;
    const relative = path.slice(file.base.length);
    for (let r = file.rules.length - 1; r >= 0; r--) {
      const rule = file.rules[r];
      if (rule && (directory || !rule.dirOnly) && rule.match.test(relative)) return !rule.negated;
    }
  }
  return false;
}
