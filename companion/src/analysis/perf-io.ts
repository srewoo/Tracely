import { familyOf, type SyntaxNode } from './parser';

export type Family = ReturnType<typeof familyOf>;
export type IoKind = 'db' | 'http';

export const CALL_TYPES: Readonly<Record<Family, readonly string[]>> = {
  js: ['call_expression'], python: ['call'], go: ['call_expression'], java: ['method_invocation'], ruby: ['call'],
  'c-sharp': ['invocation_expression'], php: ['member_call_expression', 'scoped_call_expression', 'function_call_expression'],
  rust: ['call_expression'], cpp: ['call_expression'],
};

interface Callee { readonly recv: string; readonly method: string; readonly args: string }

const field = (n: SyntaxNode | null, name: string): string => n?.childForFieldName(name)?.text ?? '';
const bare = (t: string): string => t.replace(/<.*$/s, '');

/** Splits a call into receiver text and method name; field names differ per grammar. */
export function calleeOf(n: SyntaxNode, family: Family): Callee | null {
  const fn = n.childForFieldName('function');
  const args = field(n, 'arguments');
  const of = (recv: string, method: string): Callee => ({ recv, method: bare(method), args });
  switch (family) {
    case 'js': return fn?.type === 'member_expression' ? of(field(fn, 'object'), field(fn, 'property')) : fn?.type === 'identifier' ? of('', fn.text) : null;
    case 'python': return fn?.type === 'attribute' ? of(field(fn, 'object'), field(fn, 'attribute')) : fn?.type === 'identifier' ? of('', fn.text) : null;
    case 'go': return fn?.type === 'selector_expression' ? of(field(fn, 'operand'), field(fn, 'field')) : fn?.type === 'identifier' ? of('', fn.text) : null;
    case 'java': return of(field(n, 'object'), field(n, 'name'));
    case 'ruby': return of(field(n, 'receiver'), field(n, 'method'));
    case 'c-sharp': return fn?.type === 'member_access_expression' ? of(field(fn, 'expression'), field(fn, 'name')) : fn?.type === 'identifier' ? of('', fn.text) : null;
    case 'php':
      if (n.type === 'member_call_expression') return of(field(n, 'object'), field(n, 'name'));
      if (n.type === 'scoped_call_expression') return of(field(n, 'scope'), field(n, 'name'));
      return fn?.type === 'name' ? of('', fn.text) : null;
    case 'rust':
      if (fn?.type === 'field_expression') return of(field(fn, 'value'), field(fn, 'field'));
      return fn?.type === 'scoped_identifier' ? of(field(fn, 'path'), field(fn, 'name')) : fn?.type === 'identifier' ? of('', fn.text) : null;
    case 'cpp':
      if (fn?.type === 'field_expression') return of(field(fn, 'argument'), field(fn, 'field'));
      return fn?.type === 'qualified_identifier' ? of(field(fn, 'scope'), field(fn, 'name')) : fn?.type === 'identifier' ? of('', fn.text) : null;
  }
}

/** Reduces a receiver to its dotted root: `r.db.Where(x).Order(y)` becomes `r.db`, `Foo::Bar` becomes `Foo.Bar`. */
export function chainRoot(text: string): string {
  let t = text.replace(/::|->/g, '.').replace(/[\s$@?!&*]/g, '');
  while (t.endsWith(')')) {
    let depth = 0;
    let i = t.length - 1;
    for (; i >= 0; i--) {
      if (t[i] === ')') depth++;
      else if (t[i] === '(' && --depth === 0) break;
    }
    t = t.slice(0, Math.max(i, 0)).replace(/\.?\w*$/, '');
  }
  return t;
}

const DB_LAST = /(^|\.|_)(db|database|repo|repository|dao|model|models|store|client|collection|conn|connection|session|tx|pool|knex|prisma|mongo|mongoose|redis|orm|em|entitymanager|sql|gorm|cursor)$/i;
const DB_CAMEL = /[a-z0-9](Repository|Repo|Dao|DAO|Model|Client|Db|DB|Store|Collection|Connection|Pool|Cursor)$/;
const DB_PREFIX = new Set(['prisma', 'db', 'database', 'knex', 'mongo', 'mongoose', 'orm', 'em', 'tx', 'session', 'conn', 'connection', 'pool', 'gorm', 'sql', 'entitymanager']);
const REDIS = /(^|\.|_)(redis|rdb)$|[a-z0-9]Redis$/i;
const SERVICE = /[a-z0-9]Service$|(^|\.|_)service$/i;
const VERBS = new Set(['find', 'findone', 'findbyid', 'findall', 'findmany', 'findunique', 'query', 'queryrow', 'querycontext', 'queryrowcontext', 'exec', 'execcontext', 'execute', 'executequery', 'save', 'insert', 'insertone', 'update', 'updateone', 'upsert', 'delete', 'deleteone', 'deletebyid', 'select', 'count', 'aggregate', 'collection', 'existsbyid']);
const READ_VERBS = new Set(['find', 'findone', 'findbyid', 'findall', 'findmany', 'findunique', 'query']);
const GORM = new Set(['where', 'first', 'find', 'create']);
// On a repository or DAO, a method named for what it fetches or writes (`GetAttachment`, `getUserById`) is a round trip.
const DATA_OWNER = /(repo|repository|dao)$/i;
const GO_STORE = /(^|\.)store$/i;
const DATA_VERB = /^(Get|List|Find|Create|Update|Delete|Upsert|Insert|Save|Fetch|get|find|fetch|create|update|delete|upsert|insert|save)[A-Z]/;
const REDIS_VERBS = new Set(['get', 'set', 'hget', 'hset', 'hgetall', 'del']);
const DJANGO = new Set(['filter', 'get', 'count', 'exists', 'first', 'create', 'get_or_create']);
const BATCH = /many|batch|bulk/i;
const IN_LIST = /\bIN\s*[(?:@$]/i;

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'request', 'postform']);
const HTTP_RECV = /^(axios|got|ky|superagent|http|https|requests|httpx|aiohttp|cpr|faraday|httparty|restclient|typhoeus|net\.http|reqwest|(http|api|rest|web)_?client|resttemplate|webclient|guzzle|unirest)$/i;
const HTTP_ANY = /^(resttemplate|webclient|net\.http|faraday|httparty|restclient)$/i;
const BARE_HTTP = new Set(['fetch', 'axios', 'got', 'ky', '$fetch', 'urlopen', 'curl_exec', 'curl_easy_perform']);
const CS_HTTP = /^(get|post|put|delete|patch|send|head)(string|stream|bytearray|fromjson|asjson)?async$/i;

const lastSeg = (root: string): string => root.split('.').pop() ?? '';

function isDb(root: string, method: string, args: string): boolean {
  const m = method.toLowerCase();
  if (BATCH.test(method) || IN_LIST.test(args)) return false;
  if (lastSeg(root) === 'objects') return DJANGO.has(method);
  if (REDIS.test(root)) return REDIS_VERBS.has(m) || VERBS.has(m);
  const segs = root.split('.');
  const known = DB_LAST.test(root) || DB_CAMEL.test(lastSeg(root)) || segs.slice(0, -1).some((s) => DB_PREFIX.has(s.toLowerCase()));
  if (known && (VERBS.has(m) || (GORM.has(m) && /(^|\.)(db|gorm|tx)$/i.test(root)))) return true;
  if (DATA_OWNER.test(lastSeg(root)) && DATA_VERB.test(method)) return true;
  return SERVICE.test(lastSeg(root)) && READ_VERBS.has(m);
}

function isHttp(root: string, method: string, family: Family): boolean {
  const m = method.toLowerCase();
  if (!root) return BARE_HTTP.has(method);
  if (BATCH.test(method)) return false;
  const last = lastSeg(root);
  if (HTTP_ANY.test(root) || HTTP_ANY.test(last)) return m !== 'new';
  if (HTTP_RECV.test(root) || HTTP_RECV.test(last)) return HTTP_METHODS.has(m);
  if (family === 'c-sharp') return /client$/i.test(last) && CS_HTTP.test(method);
  if (family === 'php') return m === 'request' || m === 'requestasync';
  // Plain `client.Get(...)` is an HTTP client in Go and Rust; elsewhere it is too ambiguous.
  if ((family === 'go' || family === 'rust') && /client$/i.test(last)) return HTTP_METHODS.has(m) || m === 'do';
  return false;
}

/** Classifies a call node as a database or HTTP round trip, or null when unsure. */
export function classifyCall(n: SyntaxNode, family: Family): IoKind | null {
  const callee = calleeOf(n, family);
  if (!callee?.method) return null;
  const root = chainRoot(callee.recv);
  // A Redis client's Get is a cache round trip, not HTTP, even where `client.Get` usually means HTTP (Go).
  if (/redis|(^|_)rdb$/i.test(lastSeg(root))) return REDIS_VERBS.has(callee.method.toLowerCase()) || isDb(root, callee.method, callee.args) ? 'db' : null;
  if (isHttp(root, callee.method, family)) return 'http';
  // Only in Go: a `store` elsewhere is usually state held in memory (Redux, Pinia).
  if (family === 'go' && GO_STORE.test(root) && DATA_VERB.test(callee.method) && !BATCH.test(callee.method)) return 'db';
  return root && isDb(root, callee.method, callee.args) ? 'db' : null;
}
