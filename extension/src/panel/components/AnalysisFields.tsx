import type { RunContext } from '@tracely/shared';

export interface ContextFields {
  readonly route: string;
  readonly errorText: string;
  readonly steps: string;
  readonly runtime: string;
  readonly source: string;
}

export const EMPTY_CONTEXT: ContextFields = { route: '', errorText: '', steps: '', runtime: '', source: '' };

export function compactContext(fields: ContextFields): { context?: RunContext } {
  const route = fields.route.trim();
  const errorText = fields.errorText.trim();
  const steps = fields.steps.trim();
  const runtime = fields.runtime.trim();
  const source = fields.source.trim();
  const context: RunContext = {
    ...(route ? { route } : {}),
    ...(errorText ? { errorText } : {}),
    ...(steps ? { steps } : {}),
    ...(runtime ? { runtime } : {}),
    ...(source ? { source } : {}),
  };
  return Object.keys(context).length > 0 ? { context } : {};
}

export function ContextFieldsView({ value, onChange }: {
  readonly value: ContextFields;
  readonly onChange: (next: ContextFields) => void;
}) {
  return (
    <>
      <label class="field"><span>Route or URL</span>
        <input class="input mono" placeholder="/cart/checkout" value={value.route} onInput={(e) => onChange({ ...value, route: e.currentTarget.value })} />
      </label>
      <label class="field"><span>Error text</span>
        <textarea class="input mono" rows={3} maxLength={16384} placeholder="TypeError: Cannot read properties of undefined…" value={value.errorText} onInput={(e) => onChange({ ...value, errorText: e.currentTarget.value })} />
      </label>
      <label class="field"><span>Steps to reproduce</span>
        <textarea class="input" rows={3} maxLength={16384} value={value.steps} onInput={(e) => onChange({ ...value, steps: e.currentTarget.value })} />
      </label>
      {(value.runtime || value.source.startsWith('Local app')) && (
        <label class="field"><span>Captured errors and failed requests</span>
          <textarea class="input mono" rows={4} maxLength={16384} placeholder="Nothing captured yet. Reproduce the bug, then trace again." value={value.runtime} onInput={(e) => onChange({ ...value, runtime: e.currentTarget.value })} />
        </label>
      )}
    </>
  );
}
