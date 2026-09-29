import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

export function Section({ title, hint, children }: {
  readonly title: string;
  readonly hint?: string;
  readonly children: ComponentChildren;
}) {
  const id = useId();
  return (
    <section class="section" aria-labelledby={id}>
      <div class="section-head">
        <h2 id={id}>{title}</h2>
        {hint && <p class="small muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
