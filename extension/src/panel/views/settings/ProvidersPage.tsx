import { useEffect, useState } from 'preact/hooks';
import { PROVIDER_LABELS, type ProviderKind } from '@tracely/shared';
import { checkAllProviders, checkModelReachable, setAllowedProviders, setLocalOnly } from '../../actions/providers';
import { reportError } from '../../actions/errors';
import { setDefaultModel } from '../../actions/settings';
import { toErrorPayload } from '../../api';
import { ModelPicker } from '../../components/ModelPicker';
import { ProviderCard } from '../../components/ProviderCard';
import { QualityCard } from '../../components/QualityCard';
import { Section } from '../../components/Section';
import { PROVIDER_ORDER } from '../../settings-schema';
import { settings } from '../../state';

function CheckModel() {
  const choice = settings.value.defaultModel;
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | string>('idle');
  useEffect(() => setState('idle'), [choice?.provider, choice?.model]);
  if (!choice) return null;
  const check = async (): Promise<void> => {
    setState('checking');
    try {
      await checkModelReachable(choice.provider, choice.model);
      setState('ok');
    } catch (err) {
      setState(toErrorPayload(err).message);
    }
  };
  return (
    <div class="row small">
      <button class="btn btn-sm" disabled={state === 'checking'} onClick={() => void check()}>{state === 'checking' ? 'Checking…' : 'Check model'}</button>
      {state === 'ok' && <span class="status-passed">Reachable with your key</span>}
      {state !== 'idle' && state !== 'ok' && state !== 'checking' && <span class="field-error">{state}</span>}
    </div>
  );
}

function AllowedProviders() {
  const allowed = settings.value.allowedProviders;
  const toggle = (kind: ProviderKind, on: boolean): void => {
    const current = allowed ?? [...PROVIDER_ORDER];
    const next = on ? [...current, kind] : current.filter((k) => k !== kind);
    void setAllowedProviders(next.length === PROVIDER_ORDER.length ? null : next).catch(reportError);
  };
  return (
    <Section title="Allowed providers" hint="Providers you turn off here are never contacted, even if a key is saved.">
      <div class="allowed">
        {PROVIDER_ORDER.map((k) => (
          <label key={k} class="check">
            <input type="checkbox" checked={!allowed || allowed.includes(k)} onChange={(e) => toggle(k, e.currentTarget.checked)} />
            <span>{PROVIDER_LABELS[k]}</span>
          </label>
        ))}
      </div>
    </Section>
  );
}

export function ProvidersPage() {
  useEffect(() => { void checkAllProviders().catch(reportError); }, []);
  return (
    <>
      <Section title="Local-only mode" hint="When on, Tracely never sends code to a remote provider. Only Ollama and local OpenAI-compatible servers can be used.">
        <label class="check">
          <input type="checkbox" checked={settings.value.localOnly} onChange={(e) => void setLocalOnly(e.currentTarget.checked).catch(reportError)} />
          <span>Keep all analysis on this machine</span>
        </label>
      </Section>
      <Section title="Default model" hint="Used for every repository unless you pick another model for a single analysis.">
        <div class="stack" style={{ gap: '8px' }}>
          <ModelPicker label="Model" value={settings.value.defaultModel} onChange={setDefaultModel} />
          <CheckModel />
        </div>
      </Section>
      <Section title="Providers" hint="Keys are stored encrypted in this browser. Remote providers only receive code after you confirm, once per repository.">
        <div class="stack" style={{ gap: '10px' }}>
          {PROVIDER_ORDER.map((kind) => <ProviderCard key={kind} kind={kind} />)}
        </div>
      </Section>
      <AllowedProviders />
      {/* How each model's findings were judged; lives here, next to the choice it informs, not on Overview. */}
      <QualityCard />
    </>
  );
}
