import { endLineOf, familyOf, lineOf, walk, type SyntaxNode } from './parser';
import { callSite, isBuiltString, isPlainLiteral, type CallSite } from './security-ast';
import { isTestFile } from './tests';
import { spliceRisk } from './sql-fragments';
import type { SourceFile } from './files';
import type { StaticIssue } from './rules';

/**
 * Injection-shaped code the parser can see on its own: a query, shell command, or code string assembled
 * from non-literal values and handed straight to the call that runs it. Deliberately narrow: a value built
 * in one place and run in another is left to the model review, so these rules stay quiet on safe code.
 */

type Family = ReturnType<typeof familyOf>;
type Issue = Omit<StaticIssue, 'file' | 'line' | 'endLine'>;

const FIXTURE_PATH = /(^|\/)(test|tests|spec|__tests__|fixtures?|examples?|samples?|demos?|mocks?|testdata|testsupport)\//i;

const SQL_SINK = /^(query|execute|executemany|executescript|exec|raw|queryRaw|executeRaw|\$queryRawUnsafe|\$executeRawUnsafe|Query|QueryRow|QueryContext|QueryRowContext|Exec|ExecContext|executeQuery|executeUpdate|executeLargeUpdate|addBatch|prepareStatement|prepareCall|prepare|createQuery|createNativeQuery|createSQLQuery|find_by_sql|count_by_sql|select_all|select_one|select_value|select_rows|exec_query|text|rawQuery|execSQL|whereRaw|selectRaw|orderByRaw|havingRaw|unprepared|statement|SqlCommand|ExecuteSqlRaw|FromSqlRaw|ExecuteSqlCommand|FromSql)$/;
const SQL_TEXT = /\b(select\s[\s\S]*?\sfrom|insert\s+into|update\s+[\w."`[\]]+\s+set|delete\s+from|merge\s+into|drop\s+table|truncate\s+table)\b/i;

const SHELL_SINK: Partial<Record<Family, RegExp>> = {
  js: /^(?:(?:child_process|childProcess|cp)\.)?(?:exec|execSync)$/,
  python: /^(?:os\.(?:system|popen)|subprocess\.(?:getoutput|getstatusoutput)|commands\.getoutput)$/,
  ruby: /^(?:Kernel\.)?(?:system|exec|spawn)$|^IO\.popen$|^Open3\.\w+$/,
  php: /^(?:exec|shell_exec|system|passthru|popen|proc_open)$/,
  java: /getRuntime\(\)\s*\.\s*exec$/,
};
const PY_SHELL_TRUE = /^subprocess\.(?:run|call|check_call|check_output|Popen)$/;
const GO_COMMAND = /^exec\.Command(?:Context)?$/;

const EVAL_SINK: Partial<Record<Family, RegExp>> = {
  js: /^(?:eval|new\s+Function|Function)$/,
  python: /^(?:eval|exec)$/,
  ruby: /^(?:Kernel\.)?eval$|(?:^|\.)(?:instance_eval|class_eval|module_eval)$/,
  php: /^(?:eval|assert|create_function)$/,
};

const SQL: Issue = {
  rule: 'sql-built-from-strings', title: 'SQL query is built from strings', severity: 'high', category: 'security',
  summary: 'The query text is assembled from values at runtime and passed straight to the database. If any of those values comes from a request, someone can change what the query does (SQL injection).',
  trigger: 'A request value containing a quote or SQL, such as \' OR 1=1 --',
  verify: 'Trace each value in the query back to its source and check whether a user can set it.',
  fix: 'Pass the values as bound parameters (?, $1, :name) instead of putting them in the query text.',
};
/** Same rule, lower severity: a column name or limit from the caller, which may well be checked there. */
const SQL_NAME: Issue = {
  ...SQL, title: 'SQL column or limit comes from the caller unchecked', severity: 'low',
  summary: 'A column name, sort order or limit is put into the query text from a function parameter. This function does not check it, so the query is only safe if every caller does.',
  verify: 'Check that every caller takes the value from a fixed list or turns it into a number.',
  fix: 'Look the name up in a fixed table here, with a fixed fallback, and convert limits with Number() or bind them.',
};
const SHELL: Issue = {
  rule: 'command-built-from-strings', title: 'Shell command is built from strings', severity: 'high', category: 'security',
  summary: 'A command line is assembled from values at runtime and run through a shell. If any of those values comes from a user, they can run their own commands on this machine (command injection).',
  trigger: 'A value containing ;, |, $( ) or backticks',
  verify: 'Trace each value in the command back to its source and check whether a user can set it.',
  fix: 'Run the program directly with an argument list and no shell (execFile, subprocess.run([...]), exec.Command(name, args...)).',
};
const EVAL: Issue = {
  rule: 'eval-of-dynamic-code', title: 'Code is evaluated from a runtime value', severity: 'high', category: 'security',
  summary: 'A value that is not a fixed literal is run as code. If any part of it comes from a user, they can run arbitrary code inside this process.',
  trigger: 'A value that contains code instead of the expected data',
  verify: 'Trace the evaluated value back to its source and check whether a user can set or influence it.',
  fix: 'Parse the data instead of running it (JSON.parse, ast.literal_eval), or dispatch to a fixed set of functions.',
};
const HTML: Issue = {
  rule: 'html-from-variable', title: 'HTML is set from a variable without sanitizing', severity: 'medium', category: 'security',
  summary: 'A value that is not a fixed literal is inserted into the page as HTML. If it contains user content, a script in it runs in other users\' browsers (cross-site scripting).',
  trigger: 'Content containing <script> or an onerror= attribute',
  verify: 'Check where this value comes from and whether it can contain user-supplied text.',
  fix: 'Set textContent instead, or sanitize the value first (for example with DOMPurify).',
};

const SANITIZED = /sanitiz|purify|escape|xss/i;
/**
 * Values that visibly come from outside the app. Plain innerHTML rendering of the app's own markup is
 * everywhere in vanilla JS, so innerHTML is only reported when one of these reaches it; the model review
 * judges the rest.
 */
const EXTERNAL = /\b(?:location\.(?:search|hash|href)|document\.(?:cookie|referrer|URL)|URLSearchParams|searchParams|(?:e|ev|evt|event|msg|message)\.data\b|req(?:uest)?\.(?:body|query|params)|responseText|localStorage|sessionStorage|clipboardData)|\.value\b/;
/** Generated or vendored code: findings there cannot be fixed in place. */
const GENERATED_PATH = /(^|\/)(dist[^/]*|build|out|vendor|third_party|node_modules)\/|\.min\.[cm]?js$/i;
const MAX_LINE = 400;

function shellIssue(call: CallSite, family: Family): boolean {
  const first = call.args[0];
  if (family === 'go') {
    if (!GO_COMMAND.test(call.callee)) return false;
    const dashC = call.args.findIndex((a) => /^["`]-c["`]$/.test(a.text));
    return dashC >= 0 && call.args.slice(dashC + 1).some(isBuiltString);
  }
  if (!first || !isBuiltString(first)) return false;
  if (family === 'python' && PY_SHELL_TRUE.test(call.callee)) return call.args.some((a) => /^shell\s*=\s*True$/.test(a.text));
  // Ruby's system/exec/spawn with several arguments run the program directly, without a shell.
  if (family === 'ruby' && call.args.length > 1) return false;
  return SHELL_SINK[family]?.test(call.callee) === true;
}

function evalIssue(call: CallSite, family: Family): boolean {
  if (!EVAL_SINK[family]?.test(call.callee)) return false;
  const code = /Function$/.test(call.callee) ? call.args.at(-1) : call.args[0];
  return code !== undefined && !isPlainLiteral(code) && code.type !== 'block_argument';
}

const unsafeHtml = (value: SyntaxNode | null | undefined): boolean => value !== null && value !== undefined && !isPlainLiteral(value) && !SANITIZED.test(value.text);
const externalHtml = (value: SyntaxNode | null | undefined): boolean => unsafeHtml(value) && EXTERNAL.test(value?.text ?? '');

/** The node to report when `n` writes HTML from a variable (JS and TS only). */
function htmlSink(n: SyntaxNode, call: CallSite | null): SyntaxNode | null {
  if (n.type === 'assignment_expression' || n.type === 'augmented_assignment_expression') {
    const prop = n.childForFieldName('left')?.childForFieldName('property')?.text;
    return (prop === 'innerHTML' || prop === 'outerHTML') && externalHtml(n.childForFieldName('right')) ? n : null;
  }
  if (n.type === 'jsx_attribute' && n.namedChildren[0]?.text === 'dangerouslySetInnerHTML') {
    const html = /__html\s*:\s*([^}]+)/.exec(n.text)?.[1]?.trim() ?? '';
    return html && !/^(['"`])[^$]*\1$/.test(html) && !SANITIZED.test(html) ? n : null;
  }
  if (!call) return null;
  if (call.name === 'insertAdjacentHTML' && externalHtml(call.args[1])) return n;
  if (/^document\.(write|writeln)$/.test(call.callee) && unsafeHtml(call.args[0])) return n;
  return null;
}

function issueAt(n: SyntaxNode, family: Family): Issue | null {
  const call = callSite(n);
  if (family === 'js' && htmlSink(n, call)) return HTML;
  if (n.type === 'subshell' && n.namedChildren.some((c) => c?.type === 'interpolation')) return SHELL;
  if (n.type === 'assignment_expression' && /CommandText$/.test(n.childForFieldName('left')?.text ?? '')) {
    const right = n.childForFieldName('right');
    return right && isBuiltString(right) && SQL_TEXT.test(right.text) ? SQL : null;
  }
  if (!call) return null;
  if (SQL_SINK.test(call.name)) {
    const risks = call.args.filter((a) => isBuiltString(a) && SQL_TEXT.test(a.text)).map(spliceRisk);
    if (risks.includes('values')) return SQL;
    if (risks.includes('unproven')) return SQL_NAME;
  }
  if (shellIssue(call, family)) return SHELL;
  if (evalIssue(call, family)) return EVAL;
  return null;
}

/** Injection-shaped calls in one parsed file. Test files, fixtures, generated code, and minified lines are skipped. */
export function securityIssues(file: SourceFile, root: SyntaxNode): StaticIssue[] {
  if (FIXTURE_PATH.test(file.path) || GENERATED_PATH.test(file.path) || isTestFile(file.path)) return [];
  const family = familyOf(file.lang);
  const lines = file.text.split('\n');
  const issues: StaticIssue[] = [];
  walk(root, (n) => {
    const issue = issueAt(n, family);
    if (issue && (lines[lineOf(n) - 1]?.length ?? 0) <= MAX_LINE) issues.push({ ...issue, file: file.path, line: lineOf(n), endLine: Math.min(endLineOf(n), lineOf(n) + 10) });
  });
  return issues;
}
