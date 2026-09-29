import type { Evidence } from '@tracely/shared';

const TAGS: Readonly<Record<Evidence['type'], string>> = { 'model-inferred': 'model inference', static: 'static rule', test: 'failing test' };

export function Excerpt({ evidence }: { readonly evidence: Evidence }) {
  return (
    <pre class="code"><code>
      {evidence.excerpt.split('\n').map((text, i) => (
        <span key={i}><span class="ln">{evidence.startLine + i}</span>{text}{'\n'}</span>
      ))}
    </code></pre>
  );
}

/** One cited range: an editor link, what kind of evidence it is, and the lines themselves. */
export function EvidenceFigure({ evidence, href }: { readonly evidence: Evidence; readonly href: string | undefined }) {
  return (
    <figure class="evidence">
      <figcaption class="mono small">
        <a href={href}>{evidence.file}:{evidence.startLine}–{evidence.endLine}</a>
        <span class="tag">{TAGS[evidence.type]}</span>
      </figcaption>
      <Excerpt evidence={evidence} />
    </figure>
  );
}
