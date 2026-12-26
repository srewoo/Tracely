import { TracelyError } from '@tracely/shared';
import { languageOf, parse, type SyntaxNode } from '../analysis/parser';
import { log } from '../log';
import type { FileChange } from './diff';

/** Lines where the parser met something that isn't valid code. Only subtrees that hold an error are visited. */
function errorLines(root: SyntaxNode): number[] {
  const lines: number[] = [];
  const stack: SyntaxNode[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.isError || node.isMissing) lines.push(node.startPosition.row + 1);
    // A missing brace is an unnamed node, so every child counts, not just the named ones.
    for (const child of node.children) if (child && (child.hasError || child.isMissing)) stack.push(child);
  }
  return lines.sort((a, b) => a - b);
}

async function errorsIn(file: string, text: string): Promise<number[] | null> {
  const lang = languageOf(file);
  if (!lang) return null;
  const tree = await parse(lang, text).catch((err: unknown) => {
    log('warn', 'could not check the syntax of a drafted fix', err);
    return null;
  });
  if (!tree) return null;
  try {
    return errorLines(tree.root);
  } finally {
    tree.delete();
  }
}

/**
 * Refuses a fix that breaks a file's syntax, such as one that replaces a line too few and leaves a brace
 * twice. Compared with the file before the fix, because a grammar can lag behind the language. Files in a
 * language Tracely doesn't parse are not checked. This says nothing about types or behavior.
 */
export async function checkSyntax(changes: readonly FileChange[]): Promise<void> {
  for (const { file, before, after } of changes) {
    const now = await errorsIn(file, after);
    if (!now || now.length === 0) continue;
    const was = await errorsIn(file, before);
    if (was && now.length > was.length) {
      throw new TracelyError('MODEL_OUTPUT_INVALID', `The model's fix couldn't be used: it breaks the syntax of ${file} near line ${now[0] ?? 1}. Try again, or pick another model.`);
    }
  }
}
