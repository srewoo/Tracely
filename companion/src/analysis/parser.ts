import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import type { Language as TSLanguage, Node as TSNode, Parser as TSParser } from '@vscode/tree-sitter-wasm';

// Values double as grammar file names: tree-sitter-<lang>.wasm.
export type Lang = 'typescript' | 'tsx' | 'javascript' | 'python' | 'java' | 'go' | 'ruby' | 'c-sharp' | 'php' | 'rust' | 'cpp';
export type SyntaxNode = TSNode;

const EXTENSIONS: Readonly<Record<string, Lang>> = {
  '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'tsx',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.py': 'python', '.java': 'java', '.go': 'go', '.rb': 'ruby', '.cs': 'c-sharp', '.php': 'php', '.rs': 'rust',
  // The C++ grammar also parses C well enough for functions, calls, and error handling.
  '.c': 'cpp', '.h': 'cpp', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.c++': 'cpp', '.hh': 'cpp', '.hpp': 'cpp', '.hxx': 'cpp',
};

export const languageOf = (file: string): Lang | null => EXTENSIONS[extname(file).toLowerCase()] ?? null;

/** Family used by rules and extractors: TS, TSX, and JS share one grammar shape. */
export const familyOf = (lang: Lang): 'js' | Exclude<Lang, 'typescript' | 'tsx' | 'javascript'> =>
  lang === 'typescript' || lang === 'tsx' || lang === 'javascript' ? 'js' : lang;

type TreeSitter = typeof import('@vscode/tree-sitter-wasm');

// The WASM runtime and grammars ship with the companion; nothing is downloaded.
// Loaded on first use so the host starts fast, and investigations still work if mapping can't load.
let runtime: { ts: TreeSitter; dir: string } | null = null;
let ready: Promise<void> | null = null;
const languages = new Map<Lang, Promise<TSLanguage>>();
const parsers = new Map<Lang, TSParser>();

function load(): { ts: TreeSitter; dir: string } {
  if (runtime) return runtime;
  const require = createRequire(import.meta.url);
  const ts = require('@vscode/tree-sitter-wasm') as TreeSitter;
  runtime = { ts, dir: join(dirname(require.resolve('@vscode/tree-sitter-wasm/package.json')), 'wasm') };
  return runtime;
}

async function parserFor(lang: Lang): Promise<TSParser> {
  const { ts: TS, dir: WASM_DIR } = load();
  ready ??= TS.Parser.init({ locateFile: (file: string) => join(WASM_DIR, file) });
  await ready;
  const cached = parsers.get(lang);
  if (cached) return cached;
  let language = languages.get(lang);
  if (!language) {
    language = TS.Language.load(join(WASM_DIR, `tree-sitter-${lang}.wasm`));
    languages.set(lang, language);
  }
  const parser = new TS.Parser();
  parser.setLanguage(await language);
  parsers.set(lang, parser);
  return parser;
}

/** Parses source text; the caller must call `tree.delete()` when done, since WASM memory isn't garbage-collected. */
export async function parse(lang: Lang, source: string): Promise<{ root: SyntaxNode; delete: () => void } | null> {
  const tree = (await parserFor(lang)).parse(source);
  if (!tree) return null;
  return { root: tree.rootNode, delete: () => tree.delete() };
}

/** Depth-first walk over named nodes, in source order. A stack of its own: source can nest thousands deep. */
export function walk(node: SyntaxNode, visit: (n: SyntaxNode) => void): void {
  const stack: SyntaxNode[] = [node];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    visit(next);
    const children = next.namedChildren;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }
}

export const lineOf = (n: SyntaxNode): number => n.startPosition.row + 1;
export const endLineOf = (n: SyntaxNode): number => n.endPosition.row + 1;

/** Named children that aren't comments: what "does this block do anything?" should look at. */
export const statements = (n: SyntaxNode): SyntaxNode[] =>
  n.namedChildren.filter((c): c is SyntaxNode => c !== null && !c.type.includes('comment'));

/** Strips quotes from a string literal node's text. */
export const unquote = (text: string): string => text.replace(/^[`'"]+|[`'"]+$/g, '');
