import { endLineOf, familyOf, lineOf, walk, type Lang, type SyntaxNode } from './parser';

export interface Definition {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly endLine: number;
  /** Names this function calls, in source order, de-duplicated. */
  readonly calls: readonly string[];
}

type Family = ReturnType<typeof familyOf>;

function definitionName(n: SyntaxNode, family: Family): string | null {
  switch (family) {
    case 'js':
      if (n.type === 'function_declaration' || n.type === 'method_definition' || n.type === 'generator_function_declaration') return n.childForFieldName('name')?.text ?? null;
      // Old-style methods: app.set = function set() {} or exports.parse = (s) => {}.
      if (n.type === 'assignment_expression' && /function|arrow_function/.test(n.childForFieldName('right')?.type ?? '')) {
        const left = n.childForFieldName('left');
        return left?.type === 'member_expression' ? left.childForFieldName('property')?.text ?? null : left?.type === 'identifier' ? left.text : null;
      }
      if (n.type === 'variable_declarator') {
        const value = n.childForFieldName('value')?.type;
        return value === 'arrow_function' || value === 'function_expression' || value === 'function' ? n.childForFieldName('name')?.text ?? null : null;
      }
      return null;
    case 'python': return n.type === 'function_definition' ? n.childForFieldName('name')?.text ?? null : null;
    case 'java': return n.type === 'method_declaration' ? n.childForFieldName('name')?.text ?? null : null;
    case 'go': return n.type === 'function_declaration' || n.type === 'method_declaration' ? n.childForFieldName('name')?.text ?? null : null;
    case 'ruby': return n.type === 'method' ? n.childForFieldName('name')?.text ?? null : null;
    case 'c-sharp': return n.type === 'method_declaration' || n.type === 'local_function_statement' ? n.childForFieldName('name')?.text ?? null : null;
    case 'php': return n.type === 'function_definition' || n.type === 'method_declaration' ? n.childForFieldName('name')?.text ?? null : null;
    case 'rust': return n.type === 'function_item' ? n.childForFieldName('name')?.text ?? null : null;
    case 'cpp': return n.type === 'function_definition' ? cppFunctionName(n) : null;
  }
}

/** `int Cart::total(int x) const` → "total". The name sits under pointer or reference declarators. */
function cppFunctionName(def: SyntaxNode): string | null {
  let d = def.childForFieldName('declarator');
  for (let depth = 0; d && d.type !== 'function_declarator' && depth < 4; depth++) d = d.childForFieldName('declarator');
  const name = d?.type === 'function_declarator' ? d.childForFieldName('declarator')?.text : undefined;
  const last = name?.split('::').pop()?.replace(/^~/, '');
  return last && /^[A-Za-z_]\w*$/.test(last) ? last : null;
}

function callName(n: SyntaxNode, family: Family): string | null {
  switch (family) {
    case 'js': {
      if (n.type !== 'call_expression') return null;
      const fn = n.childForFieldName('function');
      if (fn?.type === 'identifier') return fn.text;
      return fn?.type === 'member_expression' ? fn.childForFieldName('property')?.text ?? null : null;
    }
    case 'python': {
      if (n.type !== 'call') return null;
      const fn = n.childForFieldName('function');
      if (fn?.type === 'identifier') return fn.text;
      return fn?.type === 'attribute' ? fn.childForFieldName('attribute')?.text ?? null : null;
    }
    case 'java': return n.type === 'method_invocation' ? n.childForFieldName('name')?.text ?? null : null;
    case 'go': {
      if (n.type !== 'call_expression') return null;
      const fn = n.childForFieldName('function');
      if (fn?.type === 'identifier') return fn.text;
      return fn?.type === 'selector_expression' ? fn.childForFieldName('field')?.text ?? null : null;
    }
    case 'ruby': return n.type === 'call' ? n.childForFieldName('method')?.text ?? null : null;
    case 'c-sharp': {
      if (n.type !== 'invocation_expression') return null;
      const fn = n.childForFieldName('function');
      if (fn?.type === 'identifier') return fn.text;
      return fn?.type === 'member_access_expression' ? fn.childForFieldName('name')?.text ?? null : null;
    }
    case 'php':
      if (n.type === 'function_call_expression') return n.childForFieldName('function')?.type === 'name' ? n.childForFieldName('function')?.text ?? null : null;
      return n.type === 'member_call_expression' || n.type === 'scoped_call_expression' ? n.childForFieldName('name')?.text ?? null : null;
    case 'rust': {
      if (n.type !== 'call_expression') return null;
      const fn = n.childForFieldName('function');
      if (fn?.type === 'identifier') return fn.text;
      if (fn?.type === 'field_expression') return fn.childForFieldName('field')?.text ?? null;
      return fn?.type === 'scoped_identifier' ? fn.childForFieldName('name')?.text ?? null : null;
    }
    case 'cpp': {
      if (n.type !== 'call_expression') return null;
      const fn = n.childForFieldName('function');
      if (fn?.type === 'identifier') return fn.text;
      if (fn?.type === 'field_expression') return fn.childForFieldName('field')?.text ?? null;
      if (fn?.type === 'qualified_identifier' || fn?.type === 'template_function') return fn.text.replace(/<.*$/s, '').split('::').pop() ?? null;
      return null;
    }
  }
}

/** Calls made anywhere inside a node (a function body or an inline route handler). */
export function callsIn(node: SyntaxNode, lang: Lang): string[] {
  const family = familyOf(lang);
  const names: string[] = [];
  walk(node, (n) => {
    if (n.id === node.id) return;
    const name = callName(n, family);
    if (name && !names.includes(name)) names.push(name);
  });
  return names;
}

export function definitionsIn(root: SyntaxNode, file: string, lang: Lang): Definition[] {
  const family = familyOf(lang);
  const defs: Definition[] = [];
  walk(root, (n) => {
    const name = definitionName(n, family);
    if (name) defs.push({ name, file, line: lineOf(n), endLine: endLineOf(n), calls: callsIn(n, lang) });
  });
  return defs;
}

export type SymbolIndex = ReadonlyMap<string, readonly Definition[]>;

export function indexDefinitions(defs: readonly Definition[]): SymbolIndex {
  const index = new Map<string, Definition[]>();
  for (const d of defs) index.set(d.name, [...(index.get(d.name) ?? []), d]);
  return index;
}

/** Resolves a name, preferring a definition in the caller's own file. */
export function resolve(index: SymbolIndex, name: string, fromFile: string): Definition | undefined {
  const candidates = index.get(name);
  return candidates?.find((d) => d.file === fromFile) ?? (candidates?.length === 1 ? candidates[0] : undefined);
}
