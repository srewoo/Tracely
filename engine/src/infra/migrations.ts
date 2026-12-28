import { excerptOf, type InfraIssue } from './types';

interface Statement {
  readonly sql: string;
  readonly line: number;
  readonly endLine: number;
}

/** Blanks comments and string contents (keeping newlines) so `--` or `;` inside a literal cannot confuse the splitter. */
export function stripSql(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    const n = text[i + 1];
    if (c === '-' && n === '-') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop - 1;
    } else if (c === "'") {
      let j = i + 1;
      while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
      out += `'${text.slice(i + 1, j).replace(/[^\n]/g, ' ')}'`;
      i = j;
    } else out += c;
  }
  return out;
}

function splitStatements(clean: string): Statement[] {
  const out: Statement[] = [];
  let line = 1;
  let start = 0;
  let startLine = 1;
  for (let i = 0; i <= clean.length; i++) {
    const c = clean[i];
    if (c === ';' || i === clean.length) {
      const sql = clean.slice(start, i);
      if (sql.trim() !== '') {
        const lead = sql.length - sql.trimStart().length;
        const skipped = (sql.slice(0, lead).match(/\n/g) ?? []).length;
        out.push({ sql: sql.trim().replace(/\s+/g, ' '), line: startLine + skipped, endLine: line });
      }
      start = i + 1;
      startLine = line;
    }
    if (c === '\n') { line++; if (start === i + 1) startLine = line; }
  }
  return out;
}

const IDENT = String.raw`(?:[\w.]+|"[^"]+"|` + '`[^`]+`' + String.raw`|\[[^\]]+\])`;
const norm = (s: string): string => (s.split('.').pop() ?? s).replace(/["`[\]]/g, '').toLowerCase();

function tableOf(sql: string): string | null {
  const m = new RegExp(String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${IDENT})`, 'i').exec(sql);
  return m?.[1] ? norm(m[1]) : null;
}

/** Top-level comma-separated clauses of an ALTER TABLE. */
function clauses(sql: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of sql) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur];
}

const NON_COLUMN_ADD = /^(?:CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX|KEY|FULLTEXT|PARTITION|EXCLUDE|PERIOD)\b/i;
const MOVES_ROWS = (c: string): boolean => /\bNOT\s+NULL\b/i.test(c) && !/\b(?:DEFAULT|GENERATED|IDENTITY|AUTO_INCREMENT|SERIAL|BIGSERIAL|SMALLSERIAL)\b/i.test(c);

function addColumnNotNull(sql: string): string | null {
  for (const part of clauses(sql)) {
    const m = /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(.+)$/i.exec(part);
    if (m?.[1] && !NON_COLUMN_ADD.test(m[1]) && MOVES_ROWS(m[1])) return m[1].split(/\s+/)[0] ?? null;
  }
  return null;
}

type Make = (rule: string, st: Statement, init: Omit<InfraIssue, 'rule' | 'line' | 'endLine' | 'excerpt' | 'category'>) => InfraIssue;

function addNotNull(st: Statement, make: Make): InfraIssue[] {
  const col = addColumnNotNull(st.sql);
  if (!col) return [];
  return [make('sql-add-not-null', st, {
    title: `Adding NOT NULL column ${norm(col)} without a default`,
    summary: 'The statement fails on any table that already has rows (existing rows would have no value), so the migration aborts on production data even though it passes on an empty test database.',
    trigger: 'ALTER TABLE ... ADD COLUMN ... NOT NULL with no DEFAULT.', severity: 'high',
    verify: 'Run the migration against a copy of production data, or insert a row first in a scratch database and re-run it.',
    fix: 'Add the column as nullable (or with a DEFAULT), backfill, then set NOT NULL in a later step.',
  })];
}

function dropsAndRenames(st: Statement, existing: boolean, created: ReadonlySet<string>, make: Make): InfraIssue[] {
  const out: InfraIssue[] = [];
  const dropped = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(\S+)/i.exec(st.sql)?.[1];
  if (existing && /\bDROP\s+COLUMN\b/i.test(st.sql)) out.push(make('sql-drop', st, dropInit('DROP COLUMN')));
  else if (dropped && !created.has(norm(dropped))) out.push(make('sql-drop', st, dropInit('DROP TABLE')));
  // Swapping a table built in this file into place renames nothing that anyone reads yet.
  const moved = /^RENAME\s+TABLE\s+(\S+)/i.exec(st.sql)?.[1];
  if ((existing && /\bRENAME\s+(?:COLUMN\b|TO\b)/i.test(st.sql)) || (moved && !created.has(norm(moved)))) {
    out.push(make('sql-rename', st, {
      title: 'Renaming a column or table in place',
      summary: 'Old app instances still running during the deploy keep using the old name and will fail on every query that touches it until they are replaced.',
      trigger: 'RENAME COLUMN / RENAME TO in a migration.', severity: 'medium',
      verify: 'Check whether the previous release is still serving traffic while this migration runs (rolling deploy, rollback window).',
      fix: 'Expand/contract: add the new name, dual-write, switch readers, and drop the old name in a later release.',
    }));
  }
  return out;
}

function typeChange(st: Statement, make: Make): InfraIssue[] {
  if (!/\bALTER\s+COLUMN\s+\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i.test(st.sql) && !/\b(?:MODIFY|CHANGE)\s+COLUMN\b/i.test(st.sql)) return [];
  return [make('sql-alter-type', st, {
    title: 'Changing a column type',
    summary: 'Changing a column type typically rewrites the table and locks it, so reads and writes queue up for as long as the rewrite takes on a large table.',
    trigger: 'ALTER COLUMN ... TYPE / MODIFY COLUMN on an existing table.', severity: 'medium',
    verify: 'Time the statement on a production-sized copy and watch for lock waits (pg_stat_activity / SHOW PROCESSLIST).',
    fix: 'Add a new column of the target type, backfill in batches, switch the code over, then drop the old column.',
  })];
}

function indexLock(st: Statement, created: ReadonlySet<string>, make: Make): InfraIssue[] {
  const idx = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+NOT\s+EXISTS\s+)?(?:\S+\s+)?ON\s+(?:ONLY\s+)?(\S+?)\s*(?:\(|USING\b)/i.exec(st.sql);
  if (!idx?.[1] || created.has(norm(idx[1]))) return [];
  return [make('sql-index-lock', st, {
    title: `Index on ${norm(idx[1])} is built without CONCURRENTLY`,
    summary: 'On PostgreSQL this blocks writes to the table while the index builds, so inserts and updates stall for the duration on a large table.',
    trigger: 'CREATE INDEX without CONCURRENTLY on a table not created in this file.', severity: 'low',
    verify: 'Check the database is PostgreSQL and the table is large or busy; time the build on a production-sized copy.',
    fix: 'Use CREATE INDEX CONCURRENTLY (in a migration that runs outside a transaction).',
  })];
}

/** CONCURRENTLY and its write lock are PostgreSQL's; MySQL, SQLite, and ClickHouse have neither. */
const otherDialect = (sql: string, path: string): boolean => /(^|\/)(mysql|mariadb|sqlite\d?|clickhouse)\//i.test(path) || sql.includes('`');

function ruleIssues(st: Statement, created: ReadonlySet<string>, make: Make, path: string): InfraIssue[] {
  const table = tableOf(st.sql);
  // A table created in this same file has no rows or live readers yet, so most rules do not apply to it.
  const existing = table !== null && !created.has(table);
  return [
    ...(existing ? addNotNull(st, make) : []),
    ...dropsAndRenames(st, existing, created, make),
    ...(existing ? typeChange(st, make) : []),
    ...(otherDialect(st.sql, path) ? [] : indexLock(st, created, make)),
  ];
}

function dropInit(what: string): Omit<InfraIssue, 'rule' | 'line' | 'endLine' | 'excerpt' | 'category'> {
  return {
    title: `${what} in a migration`,
    summary: 'Old app instances still running during the deploy will fail on queries that use what was dropped, and the data cannot be recovered without a backup.',
    trigger: `${what} runs while the previous release may still be live.`, severity: 'medium',
    verify: 'Search the previous release for references to the dropped column/table and check how long both versions overlap.',
    fix: 'Stop using it in code first, deploy, and drop it in a later migration (after a backup).',
  };
}

export function checkMigration(text: string, path = ''): InfraIssue[] {
  const lines = text.split(/\r?\n/);
  const statements = splitStatements(stripSql(text));
  const created = new Set<string>();
  const make: Make = (rule, st, init) => ({ ...init, rule, category: 'infra', line: st.line, endLine: st.endLine, excerpt: excerptOf(lines, st.line, st.endLine) });
  const out: InfraIssue[] = [];
  for (const st of statements) {
    out.push(...ruleIssues(st, created, make, path));
    const c = /^CREATE\s+(?:\w+\s+)*?(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+?)\s*(?:\(|AS\b|$)/i.exec(st.sql);
    if (c?.[1]) created.add(norm(c[1]));
  }
  return out;
}
