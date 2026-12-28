import { endLineOf, familyOf, lineOf, type SyntaxNode, walk } from './parser';
import { CALL_TYPES, classifyCall, type Family, type IoKind } from './perf-io';
import type { SourceFile } from './files';
import type { StaticIssue } from './rules';

interface Loop {
  readonly node: SyntaxNode;
  /** The part executed once per iteration. */
  readonly body: SyntaxNode;
  /** Source before the body: loop bounds, used to spot tiny fixed iteration counts. */
  readonly header: string;
  /** The collection or range being iterated, when the grammar exposes it. */
  readonly iterable: string;
  /** `cond` loops (while/do/loop/bare for) are usually pagination or polling, not per-item work. */
  readonly kind: 'each' | 'cond';
}

const LOOP_TYPES = new Set(['for_statement', 'for_in_statement', 'enhanced_for_statement', 'foreach_statement', 'for_range_loop', 'for_expression', 'for', 'while_statement', 'while_expression', 'while', 'until', 'do_statement', 'loop_expression']);
const COND_TYPES = new Set(['while_statement', 'while_expression', 'while', 'until', 'do_statement', 'loop_expression']);
const COMPREHENSIONS = new Set(['list_comprehension', 'set_comprehension', 'dictionary_comprehension', 'generator_expression']);
const JS_ITER = new Set(['forEach', 'map', 'flatMap', 'reduce', 'filter']);
const RUBY_ITER = new Set(['each', 'map', 'each_with_index', 'times']);
const ITERABLE_FIELDS = ['right', 'value', 'iterable'];
const NESTED_FN = /^(function_declaration|function_definition|method_declaration|method_definition|class_declaration|class_definition|local_function_statement)$/;
// Work started together (Promise.all, gather, errgroup) is concurrent, not serial; skipped to stay conservative.
const CONCURRENT = /^(Promise\.(all|allSettled|race|any)|asyncio\.(gather|wait))$/;
const RETRY = /sleep|backoff|retr(y|ies)|attempt/i;
const PAGING = /page|cursor|offset|next_?token|poll|continuation|has_?more|last_?id/i;
// A while/loop is per-item work only when its condition walks a result set; otherwise it is polling or paging.
const ITERATING = /has_?next|\bnext\b|\brows?\b|read_?line|\bread\b|fetch\w*|\bscan\b/i;
const MAX_TINY = 10;

const named = (n: SyntaxNode): SyntaxNode[] => n.namedChildren.filter((c): c is SyntaxNode => c !== null);
const bodyOf = (n: SyntaxNode): SyntaxNode | null => n.childForFieldName('body') ?? (n.type === 'foreach_statement' || n.type === 'for_statement' ? named(n).at(-1) ?? null : null);

function iterableOf(n: SyntaxNode): string {
  for (const f of ITERABLE_FIELDS) {
    const t = n.childForFieldName(f);
    if (t && n.type !== 'while_statement') return t.text;
  }
  const range = named(n).find((c) => c.type === 'range_clause');
  return range?.childForFieldName('right')?.text ?? '';
}

function statementLoop(n: SyntaxNode, family: Family): Loop | null {
  if (!LOOP_TYPES.has(n.type)) return null;
  const body = bodyOf(n) ?? (n.type === 'for' || n.type === 'while' || n.type === 'until' ? n.childForFieldName('body') : null);
  if (!body) return null;
  const header = n.text.slice(0, body.startIndex - n.startIndex);
  let kind: Loop['kind'] = COND_TYPES.has(n.type) ? 'cond' : 'each';
  // Go's `for {`/`for cond {` and C-style `for (;;)` have no collection to walk.
  if (family === 'go' && !named(n).some((c) => c.type === 'range_clause' || c.type === 'for_clause')) kind = 'cond';
  if (/^for\s*\(\s*;/.test(header)) kind = 'cond';
  // `for i := 2; ; i++` has no end of its own: it retries until something works.
  if (/^for\s*\(?[^;{]*;\s*;/.test(header)) kind = 'cond';
  return { node: n, body, header, iterable: iterableOf(n), kind };
}

function callbackLoop(n: SyntaxNode, family: Family): Loop | null {
  if (family === 'js' && n.type === 'call_expression') {
    const fn = n.childForFieldName('function');
    const method = fn?.type === 'member_expression' ? fn.childForFieldName('property')?.text ?? '' : '';
    const cb = named(n.childForFieldName('arguments') ?? n).find((c) => c.type === 'arrow_function' || c.type === 'function_expression' || c.type === 'function');
    const body = cb?.childForFieldName('body');
    return JS_ITER.has(method) && body ? { node: n, body, header: '', iterable: fn?.childForFieldName('object')?.text ?? '', kind: 'each' } : null;
  }
  if (family === 'java' && n.type === 'method_invocation' && /^forEach(Ordered)?$/.test(n.childForFieldName('name')?.text ?? '')) {
    const lambda = named(n.childForFieldName('arguments') ?? n).find((c) => c.type === 'lambda_expression');
    const body = lambda?.childForFieldName('body');
    return body ? { node: n, body, header: '', iterable: n.childForFieldName('object')?.text ?? '', kind: 'each' } : null;
  }
  if (family === 'ruby' && n.type === 'call' && RUBY_ITER.has(n.childForFieldName('method')?.text ?? '')) {
    const body = n.childForFieldName('block');
    return body ? { node: n, body, header: '', iterable: n.childForFieldName('receiver')?.text ?? '', kind: 'each' } : null;
  }
  if (family === 'python' && COMPREHENSIONS.has(n.type)) {
    const body = n.childForFieldName('body');
    const clause = named(n).find((c) => c.type === 'for_in_clause');
    return body ? { node: n, body, header: '', iterable: clause?.childForFieldName('right')?.text ?? '', kind: 'each' } : null;
  }
  return null;
}

/** One query per chunk is the fix for N+1, not the problem: `range chunks(ids)`, `i += size`. */
function isBatched(loop: Loop): boolean {
  const source = /^([\w.:]+)\(/.exec(loop.iterable)?.[1] ?? '';
  const stepped = /\+=\s*(?!1\b)\w+|\brange\([^()]*(?:\([^()]*\))?[^()]*,[^()]*(?:\([^()]*\))?[^()]*,\s*\w+\s*\)/.test(loop.header);
  return /chunk|batch|each_slice|partition/i.test(source) || (loop.kind === 'each' && stepped);
}

const calleeText = (n: SyntaxNode): string => (n.childForFieldName('function') ?? n.childForFieldName('name'))?.text.replace(/\s/g, '') ?? '';
const isConcurrent = (n: SyntaxNode): boolean => (n.type === 'call_expression' || n.type === 'call') && CONCURRENT.test(calleeText(n));

function underConcurrent(n: SyntaxNode): boolean {
  let p = n.parent;
  for (let i = 0; p && i < 4; i++, p = p.parent) if (isConcurrent(p)) return true;
  return false;
}

/** A loop that provably runs a handful of times (`i < 3`, `range(3)`, `0..3`, a short literal list) is not a scaling risk. */
function isTiny(loop: Loop): boolean {
  const bound = /(?:<=?\s*|\brange\(\s*(?:\d+\s*,\s*)?|\.\.=?\s*|\brange\s+)(\d+)\b/.exec(loop.header);
  if (bound && Number(bound[1]) <= MAX_TINY) return true;
  const it = loop.iterable.replace(/\s/g, '');
  if (/^\d+$/.test(it) && loop.node.type === 'call') return Number(it) <= MAX_TINY;
  const literal = /^(\[|array\(|vec!\[|\[\]\w+\{|%[wi]\[|\w+\.(of|asList)\()/.test(it) && !/\bfor\b|\.\.\./.test(loop.iterable) && it.length < 200;
  return literal && (it.match(/,/g)?.length ?? 0) < MAX_TINY;
}

function firstIo(root: SyntaxNode, family: Family, seen: Set<number>): { call: SyntaxNode; kind: IoKind } | null {
  const calls = CALL_TYPES[family];
  // Source order, on a stack of its own: source can nest thousands deep.
  const stack: SyntaxNode[] = [root];
  for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
    if ((n.id !== root.id && NESTED_FN.test(n.type)) || isConcurrent(n)) continue;
    if (calls.includes(n.type) && !seen.has(n.id)) {
      const kind = classifyCall(n, family);
      if (kind) return { call: n, kind };
    }
    stack.push(...named(n).reverse());
  }
  return null;
}

const COPY = {
  db: { title: 'Database or cache call inside a loop', severity: 'medium' },
  http: { title: 'HTTP request inside a loop', severity: 'low' },
} as const;

function toIssue(file: SourceFile, loop: Loop, call: SyntaxNode, kind: IoKind): StaticIssue {
  const line = lineOf(call);
  const what = kind === 'db' ? 'database query' : 'network request';
  return {
    rule: 'io-in-loop', ...COPY[kind], category: 'performance', file: file.path, line, endLine: Math.min(endLineOf(loop.node), line + 10),
    summary: `This loop makes a ${what} for every item, so it costs one round trip per item and the time grows with the length of the list (the N+1 pattern).`,
    trigger: 'A list with many items',
    verify: 'Check how large this list can get in production and time the endpoint with a realistic size.',
    fix: 'Fetch all items in one query (WHERE id IN …, a batch API, or a join), or run the requests concurrently with a limit.',
  };
}

/** Flags the first database or HTTP call made once per iteration of a loop; one issue per loop. */
export function ioInLoopIssues(file: SourceFile, root: SyntaxNode): StaticIssue[] {
  const family = familyOf(file.lang);
  const issues: StaticIssue[] = [];
  const seen = new Set<number>();
  walk(root, (n) => {
    const loop = statementLoop(n, family) ?? callbackLoop(n, family);
    if (loop && !underConcurrent(n) && !isTiny(loop) && !isBatched(loop) && !RETRY.test(loop.node.text) && !(loop.kind === 'cond' && (!ITERATING.test(loop.header) || PAGING.test(loop.node.text)))) {
      const hit = firstIo(loop.body, family, seen);
      if (hit) {
        seen.add(hit.call.id);
        issues.push(toIssue(file, loop, hit.call, hit.kind));
      }
    }
  });
  return issues;
}
