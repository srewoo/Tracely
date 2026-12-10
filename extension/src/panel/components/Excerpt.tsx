import type { Evidence } from '@tracely/shared';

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

/** One cited range: an editor link, what kind of evidence it is, and the lines themselves. */
export function EvidenceFigure({ evidence, href }: { readonly evidence: Evidence; readonly href: string | undefined }) {
  return (
    <figure class="evidence">
      <figcaption class="mono small">
        <span class="tag">{TAGS[evidence.type]}</span>
        <a href={href}>{evidence.file}:{evidence.startLine}–{evidence.endLine}</a>
      </figcaption>
      <Excerpt evidence={evidence} />
    </figure>
  );
}
