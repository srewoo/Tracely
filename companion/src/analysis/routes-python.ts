import { lineOf, unquote, walk, type SyntaxNode } from './parser';
import { args, isPath, joinPath, type ExtractedRoute } from './route-helpers';

const PY_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'route', 'api_route']);

const keyword = (call: SyntaxNode, name: string): SyntaxNode | null | undefined =>
  args(call.childForFieldName('arguments')).find((a) => a.type === 'keyword_argument' && a.childForFieldName('name')?.text === name)?.childForFieldName('value');

/** `bp = Blueprint("auth", __name__, url_prefix="/auth")` and `router = APIRouter(prefix="/items")`. */
export function pythonPrefixes(root: SyntaxNode): Map<string, string> {
  const prefixes = new Map<string, string>();
  walk(root, (n) => {
    if (n.type !== 'assignment') return;
    const value = n.childForFieldName('right');
    const maker = value?.type === 'call' ? value.childForFieldName('function')?.text ?? '' : '';
    if (!value || !/(^|\.)(Blueprint|APIRouter)$/.test(maker)) return;
    const prefix = keyword(value, maker.endsWith('Blueprint') ? 'url_prefix' : 'prefix');
    if (prefix?.type === 'string') prefixes.set(n.childForFieldName('left')?.text ?? '', unquote(prefix.text));
  });
  return prefixes;
}

function decoratorRoute(dec: SyntaxNode, file: string, prefixes: ReadonlyMap<string, string>): Omit<ExtractedRoute, 'handler'> | null {
  const call = dec.type === 'decorator' ? dec.namedChildren[0] : null;
  if (call?.type !== 'call') return null;
  const fn = call.childForFieldName('function');
  const verb = fn?.childForFieldName('attribute')?.text;
  const first = args(call.childForFieldName('arguments'))[0];
  const raw = first?.type === 'string' ? unquote(first.text) : undefined;
  const prefix = prefixes.get(fn?.childForFieldName('object')?.text ?? '') ?? '';
  if (!verb || !PY_VERBS.has(verb) || raw === undefined || !(isPath(raw) || (prefix && raw === ''))) return null;
  // Flask and FastAPI: @app.route('/x', methods=['POST']).
  const methods = args(keyword(call, 'methods') ?? null).map((m) => unquote(m.text).toUpperCase()).filter(Boolean);
  const method = verb !== 'route' && verb !== 'api_route' ? verb.toUpperCase() : methods.length ? methods.join('|') : 'ANY';
  return { method, path: joinPath(prefix, raw), framework: 'python', file, line: lineOf(dec) };
}

/** Every route decorator on a function; one function may answer several paths. */
export function pythonRoutes(n: SyntaxNode, file: string, prefixes: ReadonlyMap<string, string>): ExtractedRoute[] {
  if (n.type !== 'decorated_definition') return [];
  const handler = n.childForFieldName('definition')?.childForFieldName('name')?.text;
  return args(n).flatMap((dec) => {
    const route = decoratorRoute(dec, file, prefixes);
    return route ? [{ ...route, ...(handler ? { handler } : {}) }] : [];
  });
}
