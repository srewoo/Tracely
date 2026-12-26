import { useState } from 'preact/hooks';
import { PROVIDER_LABELS, RECOVERY, isLocalProvider, type ProviderKind } from '@tracely/shared';
import { addManualModel, removeManualModel, removeProviderKey, saveEndpoint, saveProviderKey } from '../actions/providers';
import { reportError } from '../actions/errors';
import { toErrorPayload } from '../api';
import { credentialFor, needsKey, providerRef } from '../settings-schema';
import { providerStatus, settings, vault, type ProviderStatus } from '../state';

const KEY_HINTS: Readonly<Partial<Record<ProviderKind, string>>> = {
  anthropic: 'Create a key at console.anthropic.com → API keys.',
  openai: 'Create a key at platform.openai.com → API keys.',
  gemini: 'Create a key in Google AI Studio → Get API key.',
  xai: 'Create a key at console.x.ai → API keys.',
  compatible: 'Only needed if your server requires a bearer token.',
};

function statusText(status: ProviderStatus | undefined): string {
  switch (status?.state) {
    case 'ready': return `Ready · ${status.models.length} model${status.models.length === 1 ? '' : 's'}`;
    case 'checking': return 'Checking…';
    case 'off': return status.reason === 'local-only' ? 'Off · local-only mode is on' : 'Off · not in your allowed providers';
    case 'error': return status.error.message;
    default: return 'Not set up';
  }
}

function KeyForm({ kind, onDone }: { readonly kind: ProviderKind; readonly onDone: () => void }) {
  const [secret, setSecret] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveProviderKey(kind, secret.trim());
      setSecret('');
      onDone();
    } catch (err) {
      setError(toErrorPayload(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="stack" style={{ gap: '8px' }} onSubmit={(e) => void submit(e)}>
      <div class="row">
        <input class="input mono" aria-label={`${PROVIDER_LABELS[kind]} API key`} type={show ? 'text' : 'password'} autocomplete="off"
          spellcheck={false} placeholder="Paste your API key" value={secret} onInput={(e) => setSecret(e.currentTarget.value)} />
        <button type="button" class="btn btn-sm" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
      </div>
      <p class="small muted" style={{ margin: 0 }}>{KEY_HINTS[kind]} Stored encrypted in this browser and never synced.</p>
      {error && <p class="field-error" role="alert">{error}</p>}
      <div class="row">
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy || !secret.trim()}>{busy ? 'Checking…' : 'Save and check'}</button>
        <button class="btn btn-sm" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function EndpointField({ kind }: { readonly kind: 'ollama' | 'compatible' }) {
  const saved = kind === 'ollama' ? settings.value.providers.ollama.endpoint : settings.value.providers.compatible.baseUrl;
  const [url, setUrl] = useState(saved);
  const valid = ((): boolean => { try { return Boolean(new URL(url.trim())); } catch { return false; } })();
  return (
    <div class="row">
      <input class="input mono" aria-label={`${PROVIDER_LABELS[kind]} base URL`} spellcheck={false} aria-invalid={url !== '' && !valid}
        placeholder={kind === 'ollama' ? 'http://127.0.0.1:11434' : 'https://openrouter.ai/api/v1'} value={url} onInput={(e) => setUrl(e.currentTarget.value)} />
      <button class="btn btn-sm" disabled={!valid} onClick={() => void saveEndpoint(kind, url.trim()).catch(reportError)}>Check</button>
    </div>
  );
}

/** Model IDs typed in by hand, for providers that can't list their models. */
function ManualModels({ kind }: { readonly kind: ProviderKind }) {
  const [id, setId] = useState('');
  const manual = settings.value.providers[kind].manualModels;
  return (
    <div class="stack" style={{ gap: '6px' }}>
      {manual.length > 0 && (
        <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
          {manual.map((m) => (
            <span key={m} class="chip mono">{m}<button class="btn-link" aria-label={`Remove ${m}`} onClick={() => void removeManualModel(kind, m).catch(reportError)}>×</button></span>
          ))}
        </div>
      )}
      <form class="row" onSubmit={(e) => { e.preventDefault(); if (id.trim()) void addManualModel(kind, id.trim()).then(() => setId('')).catch(reportError); }}>
        <input class="input mono" style={{ minHeight: '28px', fontSize: '12px' }} aria-label={`Add a ${PROVIDER_LABELS[kind]} model ID`} placeholder="Model ID not listed? Type it" value={id} onInput={(e) => setId(e.currentTarget.value)} />
        <button class="btn btn-sm" type="submit" disabled={!id.trim()}>Add</button>
      </form>
    </div>
  );
}

export function ProviderCard({ kind }: { readonly kind: ProviderKind }) {
  const [editing, setEditing] = useState(false);
  const status = providerStatus.value[kind];
  const credentialId = credentialFor(kind, settings.value);
  const credential = vault.value?.credentials.find((c) => c.id === credentialId);
  const local = isLocalProvider(providerRef(kind, settings.value), undefined);
  const keyed = needsKey(kind) || kind === 'compatible';
  return (
    <article class="card provider" aria-label={PROVIDER_LABELS[kind]}>
      <div class="row">
        <strong>{PROVIDER_LABELS[kind]}</strong>
        <span class="spacer" />
        <span class={`chip ${local ? '' : 'chip-remote'}`}>{local ? 'Local' : 'Remote'}</span>
      </div>
      <p class={`small provider-status status-${status?.state ?? 'unset'}`} role="status">
        <span class="status-dot" aria-hidden="true" />{statusText(status)}
      </p>
      {status?.state === 'error' && status.error.code !== 'PROVIDER_AUTH' && <p class="small muted" style={{ margin: 0 }}>{RECOVERY[status.error.code].action}</p>}
      {(kind === 'ollama' || kind === 'compatible') && <EndpointField kind={kind} />}
      {keyed && !editing && (
        <div class="row">
          {credential && <span class="small muted mono">Key ···{credential.last4}</span>}
          <span class="spacer" />
          {credential && <button class="btn btn-ghost btn-sm" onClick={() => void removeProviderKey(kind).catch(reportError)}>Remove</button>}
          <button class="btn btn-sm" onClick={() => setEditing(true)}>{credential ? 'Replace key' : 'Add key'}</button>
        </div>
      )}
      {keyed && editing && <KeyForm kind={kind} onDone={() => setEditing(false)} />}
      {(status?.state === 'ready' || (status?.state === 'error' && status.error.code !== 'PROVIDER_AUTH')) && <ManualModels kind={kind} />}
    </article>
  );
}
