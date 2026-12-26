import { PROVIDER_LABELS, isLocalProvider } from '@tracely/shared';
import { PROVIDER_ORDER, choiceKey, parseChoiceKey, providerRef, type ModelChoice } from '../settings-schema';
import { readyModels, settings, settingsPage } from '../state';

function contextNote(tokens: number | undefined): string {
  if (!tokens) return '';
  return tokens >= 1_000_000 ? ` · ${Math.round(tokens / 1_000_000)}M context` : ` · ${Math.round(tokens / 1024)}k context`;
}

/** One select across every ready provider, grouped and labelled Local or Remote. */
export function ModelPicker({ label = 'Model', value, onChange }: {
  readonly label?: string;
  readonly value: ModelChoice | null;
  readonly onChange: (choice: ModelChoice | null) => void;
}) {
  const ready = readyModels.value;
  if (ready.length === 0) {
    return (
      <p class="notice">
        No models are ready yet.{' '}
        <button type="button" class="btn-link" onClick={() => { settingsPage.value = 'providers'; }}>Set up a provider</button>
      </p>
    );
  }
  const current = value ? choiceKey(value) : '';
  const known = ready.some((r) => choiceKey({ provider: r.provider, model: r.model.name }) === current);
  return (
    <label class="field">
      <span>{label}</span>
      <select class="input" value={known ? current : ''} onChange={(e) => onChange(parseChoiceKey(e.currentTarget.value))}>
        {!known && <option value="">Choose a model</option>}
        {PROVIDER_ORDER.map((provider) => {
          const models = ready.filter((r) => r.provider === provider);
          if (models.length === 0) return null;
          const ref = providerRef(provider, settings.value);
          const where = isLocalProvider(ref, undefined) ? 'Local' : 'Remote';
          return (
            <optgroup key={provider} label={`${PROVIDER_LABELS[provider]} · ${where}`}>
              {models.map((r) => (
                <option key={r.model.name} value={choiceKey({ provider, model: r.model.name })}>
                  {r.model.name}{contextNote(r.model.contextLength)}{where === 'Local' && !isLocalProvider(ref, r.model.name) ? ' · cloud (remote)' : ''}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
    </label>
  );
}
