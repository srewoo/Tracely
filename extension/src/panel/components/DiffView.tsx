import { showHidden } from '@tracely/shared';

function lineClass(line: string): string | undefined {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('index ')) return 'diff-meta';
  if (line.startsWith('+')) return 'diff-add';
  return line.startsWith('-') ? 'diff-del' : undefined;
}

/** A unified diff, markers kept so added and removed lines don't depend on colour. */
export function DiffView({ diff }: { readonly diff: string }) {
  return (
    <pre class="code runtime diff" aria-label="Drafted patch" tabIndex={0}>
      <code>{diff.replace(/\n$/, '').split('\n').map((line, i) => <span key={i} class={lineClass(line)}>{showHidden(line)}</span>)}</code>
    </pre>
  );
}
