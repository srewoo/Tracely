import { TracelyError } from '@tracely/shared';
import { fileIdAt } from '../git/changes';
import { applyPatch, parsePatch, unifiedPatch } from '../git/patch';
import { contentId } from '../git/worktree';
import { readRepoText } from '../repo-read';

export interface FileChange {
  readonly file: string;
  /** Content the excerpts came from; the patch is built on exactly this. */
  readonly before: string;
  readonly after: string;
}

export interface BuiltDiff {
  readonly diff: string;
  readonly base: ReadonlyArray<{ readonly file: string; readonly blob: string }>;
}

/** A unified diff (a/ and b/ prefixes) of the changed files, plus the Git blob id of each file's old content. */
export async function buildDiff(repoPath: string, changes: readonly FileChange[]): Promise<BuiltDiff> {
  const parts: string[] = [];
  const base: Array<{ file: string; blob: string }> = [];
  for (const { file, before, after } of changes) {
    if (before === after) continue;
    parts.push(unifiedPatch(file, before, after));
    base.push({ file, blob: contentId(new TextEncoder().encode(before), await fileIdAt(repoPath, 'HEAD', file)) });
  }
  if (parts.length === 0) throw new TracelyError('MODEL_OUTPUT_INVALID', "The model's fix changes nothing.");
  return { diff: parts.join(''), base };
}

const stale = (): TracelyError => new TracelyError('BAD_REQUEST', 'The patch does not apply to these files any more. Draft the fix again.');

/** The file's content with the patch in it. A Windows checkout keeps its line endings. */
function patched(text: string, patch: Parameters<typeof applyPatch>[1]): string | null {
  const direct = applyPatch(text, patch);
  if (direct !== null || !text.includes('\r\n')) return direct;
  return applyPatch(text.replaceAll('\r\n', '\n'), patch)?.replaceAll('\n', '\r\n') ?? null;
}

/** What each file would hold with the patch applied. Fails unless every part fits exactly. */
export async function applyToFiles(repoPath: string, diff: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const patch of parsePatch(diff)) {
    const text = await readRepoText(repoPath, patch.file);
    const after = text === null ? null : patched(text, patch);
    if (after === null || out.has(patch.file)) throw stale();
    out.set(patch.file, after);
  }
  return out;
}
