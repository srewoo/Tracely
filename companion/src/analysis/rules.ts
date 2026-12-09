import { redactSecretText } from '../investigate/secrets';
import { endLineOf, familyOf, lineOf, statements, walk, type SyntaxNode } from './parser';
import type { SourceFile } from './files';

export interface StaticIssue {
  readonly rule: string;
  readonly title: string;
  readonly summary: string;
  readonly trigger: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly file: string;
  readonly line: number;
  readonly endLine: number;
  readonly verify: string;
  readonly fix: string;
}

type Emit = (n: SyntaxNode, issue: Omit<StaticIssue, 'file' | 'line' | 'endLine'>) => void;

const SWALLOWED = {
  rule: 'swallowed-error',
  title: 'Error is caught and silently ignored',
  summary: 'This handler catches an error and does nothing with it, so the failure disappears and the caller carries on as if it succeeded.',
  trigger: 'Any time the protected code throws',
  severity: 'medium',
  verify: 'Force the protected call to fail and check whether the user or logs see anything.',
  fix: 'Handle the error (retry, fall back, or surface it) or at least log and rethrow.',
} as const;

const onlyLogs = (block: SyntaxNode): boolean => {
  const body = statements(block);
  return body.length === 1 && /^\s*(console\.(log|warn|error)|print|e\.printStackTrace|log\.|_?logger\.|Console\.Write|error_log|Log::|\$this->logger|std::cerr|fprintf\(stderr|printf\()/.test(body[0]?.text ?? '');
};

function jsRules(n: SyntaxNode, emit: Emit): void {
  if (n.type !== 'catch_clause') return;
  const body = n.childForFieldName('body');
  if (!body) return;
  if (statements(body).length === 0) emit(n, SWALLOWED);
  else if (onlyLogs(body)) emit(n, { ...SWALLOWED, rule: 'logged-only', title: 'Error is only logged, then ignored', severity: 'low', summary: 'The error is written to the console and execution continues, so callers never learn the operation failed.' });
}

function pythonRules(n: SyntaxNode, emit: Emit): void {
  if (n.type !== 'except_clause') return;
  const block = n.namedChildren.find((c) => c?.type === 'block');
  const body = block ? statements(block) : [];
  if (body.length === 1 && body[0]?.type === 'pass_statement') emit(n, SWALLOWED);
}

function javaRules(n: SyntaxNode, emit: Emit): void {
  if (n.type !== 'catch_clause') return;
  const block = n.namedChildren.find((c) => c?.type === 'block');
  if (!block) return;
  if (statements(block).length === 0) emit(n, SWALLOWED);
  else if (onlyLogs(block)) emit(n, { ...SWALLOWED, rule: 'logged-only', title: 'Exception is only printed, then ignored', severity: 'low' });
}

function goRules(n: SyntaxNode, emit: Emit): void {
  if (n.type === 'if_statement') {
    const cond = n.childForFieldName('condition')?.text.replace(/\s+/g, '') ?? '';
    const block = n.childForFieldName('consequence');
    if (/^err!=nil$/.test(cond) && block && statements(block).every((s) => s.type === 'statement_list' && statements(s).length === 0)) {
      emit(n, { ...SWALLOWED, rule: 'empty-err-check', title: 'Error is checked but not handled', summary: 'The code checks `err != nil` and then does nothing, so the failure is ignored.' });
    }
  }
  if (n.type === 'short_var_declaration' || n.type === 'assignment_statement') {
    const left = n.childForFieldName('left');
    const right = n.childForFieldName('right');
    const names = left?.namedChildren.map((c) => c?.text) ?? [];
    if (names.length > 1 && names[names.length - 1] === '_' && right?.namedChildren[0]?.type === 'call_expression') {
      emit(n, { ...SWALLOWED, rule: 'ignored-error-return', title: 'Returned error is discarded', severity: 'low', summary: 'The last return value (usually an error) is assigned to `_`, so a failure here goes unnoticed.' });
    }
  }
}

function rubyRules(n: SyntaxNode, emit: Emit): void {
  if (n.type === 'rescue' && !n.namedChildren.some((c) => c?.type === 'then')) emit(n, SWALLOWED);
  if (n.type === 'rescue_modifier' && n.namedChildren[1]?.type === 'nil') {
    emit(n, { ...SWALLOWED, rule: 'rescue-nil', title: 'Errors are rescued to nil', summary: '`rescue nil` hides every error from this expression and returns nil instead, which later code may not expect.' });
  }
}

// C# and PHP share the catch-clause shape: an empty or log-only `body` block.
function catchRules(n: SyntaxNode, emit: Emit): void {
  if (n.type !== 'catch_clause') return;
  const body = n.childForFieldName('body');
  if (!body) return;
  if (statements(body).length === 0) emit(n, SWALLOWED);
  else if (onlyLogs(body)) emit(n, { ...SWALLOWED, rule: 'logged-only', title: 'Exception is only logged, then ignored', severity: 'low' });
}

function phpRules(n: SyntaxNode, emit: Emit): void {
  catchRules(n, emit);
  if (n.type === 'error_suppression_expression') {
    emit(n, { ...SWALLOWED, rule: 'error-suppression', title: 'Errors are suppressed with @', severity: 'low', summary: 'The `@` operator hides every warning and error from this call, so a failure returns false or null silently.' });
  }
}

function rustRules(n: SyntaxNode, emit: Emit): void {
  if (n.type === 'let_declaration' && n.childForFieldName('pattern')?.text === '_' && /call_expression|await_expression/.test(n.childForFieldName('value')?.type ?? '')) {
    emit(n, { ...SWALLOWED, rule: 'ignored-result', title: 'Result is discarded', severity: 'low', summary: '`let _ =` throws away the returned value, so an `Err` here goes unnoticed.' });
  }
  if (n.type === 'if_expression') {
    const cond = n.childForFieldName('condition');
    const block = n.childForFieldName('consequence');
    if (cond?.type === 'let_condition' && /^Err\b/.test(cond.childForFieldName('pattern')?.text ?? '') && block && statements(block).length === 0) {
      emit(n, { ...SWALLOWED, rule: 'empty-err-check', title: 'Error is matched but not handled', summary: 'The code matches `Err(..)` and then does nothing, so the failure is ignored.' });
    }
  }
}

// C++ shares the catch-clause shape too: catch (...) {} with an empty or log-only body.
const RULES = { js: jsRules, python: pythonRules, java: javaRules, go: goRules, ruby: rubyRules, 'c-sharp': catchRules, php: phpRules, rust: rustRules, cpp: catchRules } as const;

function secretIssues(file: SourceFile): StaticIssue[] {
  // Demo apps and fixtures use placeholder secrets on purpose ("keyboard cat"); real code is what matters.
  if (/(^|\/)(test|tests|spec|__tests__|fixtures?|examples?|samples?|demos?)\//.test(file.path)) return [];
  const lines = file.text.split('\n');
  return lines.flatMap((line, i) => (redactSecretText(line).count > 0 ? [{
    rule: 'hard-coded-secret', title: 'Credential appears to be hard-coded', severity: 'high' as const,
    summary: 'A value that looks like a password, token, or API key is written directly in source code, where anyone with the code can read it.',
    trigger: 'Whenever this code is shared, logged, or committed', file: file.path, line: i + 1, endLine: i + 1,
    verify: 'Check whether this value is a real credential and whether it is still valid.', fix: 'Move it to an environment variable or secret store, then rotate it.',
  }] : []));
}

/** Runs the built-in rules on one parsed file. */
export function checkFile(file: SourceFile, root: SyntaxNode): StaticIssue[] {
  const issues: StaticIssue[] = [];
  const emit: Emit = (n, issue) => issues.push({ ...issue, file: file.path, line: lineOf(n), endLine: endLineOf(n) });
  const rule = RULES[familyOf(file.lang)];
  walk(root, (n) => rule(n, emit));
  return [...issues, ...secretIssues(file)];
}
