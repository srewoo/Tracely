import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import { useEscape, useRestoreFocus } from '../hooks';

export function Sheet({ title, onClose, children }: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ComponentChildren;
}) {
  const id = useId();
  useEscape(onClose);
  useRestoreFocus();
  return (
    <div class="sheet-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div class="sheet-head">
          <h2 id={id} class="h2">{title}</h2>
          <span class="spacer" />
          <button class="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}
