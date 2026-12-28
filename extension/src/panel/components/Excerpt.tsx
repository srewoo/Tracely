import type { Evidence } from '@tracely/shared';
import { linkProps, type FileLink } from '../links';

const TAGS: Readonly<Record<Evidence['type'], string>> = { 'model-inferred': 'model inference', static: 'static rule', test: 'failing test' };

export function Excerpt({ evidence }: { readonly evidence: Evidence }) {
  return (
    <pre class="code"><code>
      {evidence.excerpt.split('\n').map((text, i) => (
        // Each line is its own row so long lines wrap under their text, not under the line number.
        <span key={i} class="code-line"><span class="ln">{evidence.startLine + i}</span><span class="code-text">{text}</span></span>
      ))}
    </code></pre>
  );
}

/** One cited range: a link to it, what kind of evidence it is, and the lines themselves. */
export function EvidenceFigure({ evidence, link }: { readonly evidence: Evidence; readonly link: FileLink | undefined }) {
  return (
    <figure class="evidence">
      <figcaption class="mono small">
        <span class="tag">{TAGS[evidence.type]}</span>
        <a {...linkProps(link)}>{evidence.file}:{evidence.startLine}–{evidence.endLine}</a>
      </figcaption>
      <Excerpt evidence={evidence} />
    </figure>
  );
}
