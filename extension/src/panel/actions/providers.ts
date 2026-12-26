import { z } from 'zod';
import { PROVIDER_LABELS, ProviderModelSchema, isCloudModel, isLocalProvider, type ProviderKind, type ProviderModel } from '@tracely/shared';
import { companion, toErrorPayload } from '../api';
import { PROVIDER_HOSTS, PROVIDER_ORDER, credentialFor, providerRef } from '../settings-schema';
import { providerStatus, readyModels, settings, type ProviderStatus } from '../state';
import { setDefaultModel, updateSettings } from './settings';
import { addToken, removeToken } from './vault';

function setStatus(kind: ProviderKind, status: ProviderStatus): void {
  providerStatus.value = { ...providerStatus.value, [kind]: status };
}

function withManual(kind: ProviderKind, listed: readonly ProviderModel[]): ProviderModel[] {
  const names = new Set(listed.map((m) => m.name));
  return [...listed, ...settings.value.providers[kind].manualModels.filter((n) => !names.has(n)).map((name) => ({ name }))];
}

/** Local-only mode also hides models that a local server would forward elsewhere (Ollama cloud). */
function usable(kind: ProviderKind, models: ProviderModel[]): ProviderModel[] {
  if (!settings.value.localOnly) return models;
  return models.filter((m) => isLocalProvider(providerRef(kind, settings.value), m.name));
}

function isConfigured(kind: ProviderKind): boolean {
  if (kind === 'ollama') return true;
  if (kind === 'compatible') return settings.value.providers.compatible.baseUrl !== '';
  return credentialFor(kind, settings.value) !== undefined;
}

/** Lists a provider's models, which doubles as the key and endpoint check. Never throws. */
export async function checkProvider(kind: ProviderKind): Promise<void> {
  const allowed = settings.value.allowedProviders;
  if (allowed && !allowed.includes(kind)) return setStatus(kind, { state: 'off', reason: 'not-allowed' });
  if (settings.value.localOnly && !isLocalProvider(providerRef(kind, settings.value), undefined)) return setStatus(kind, { state: 'off', reason: 'local-only' });
  if (!isConfigured(kind)) return setStatus(kind, { state: 'unset' });
  const apiKeyId = credentialFor(kind, settings.value);
  setStatus(kind, { state: 'checking' });
  try {
    const models = await companion('provider.models', { provider: providerRef(kind, settings.value) }, z.array(ProviderModelSchema), { apiKeyId });
    setStatus(kind, { state: 'ready', models: usable(kind, withManual(kind, models)) });
  } catch (err) {
    const error = toErrorPayload(err);
    // Some servers can't list models; typed-in model IDs still work unless the key itself was rejected.
    const manual = usable(kind, withManual(kind, []));
    setStatus(kind, manual.length > 0 && error.code !== 'PROVIDER_AUTH' ? { state: 'ready', models: manual } : { state: 'error', error });
  }
}

/** Keeps the global default model valid: prefer a ready local model, then any ready model. */
export function ensureDefaultModel(): void {
  const ready = readyModels.value;
  const current = settings.value.defaultModel;
  if (current && ready.some((r) => r.provider === current.provider && r.model.name === current.model)) return;
  const pick = ready.find((r) => r.provider === 'ollama' && !isCloudModel(r.model.name)) ?? ready[0];
  setDefaultModel(pick ? { provider: pick.provider, model: pick.model.name } : null);
}

export async function checkAllProviders(): Promise<void> {
  await Promise.all(PROVIDER_ORDER.map(checkProvider));
  ensureDefaultModel();
}

export async function saveProviderKey(kind: ProviderKind, secret: string): Promise<void> {
  const previous = credentialFor(kind, settings.value);
  const id = await addToken({ credentialKind: 'provider', label: PROVIDER_LABELS[kind], host: PROVIDER_HOSTS[kind], secret });
  if (kind !== 'ollama') updateSettings((s) => ({ ...s, providers: { ...s.providers, [kind]: { ...s.providers[kind], credentialId: id } } }));
  if (previous) await removeToken(previous);
  await checkProvider(kind);
  ensureDefaultModel();
}

export async function removeProviderKey(kind: ProviderKind): Promise<void> {
  const id = credentialFor(kind, settings.value);
  if (kind === 'ollama' || !id) return;
  updateSettings((s) => ({ ...s, providers: { ...s.providers, [kind]: { ...s.providers[kind], credentialId: undefined } } }));
  await removeToken(id);
  await checkProvider(kind);
  ensureDefaultModel();
}

const originOf = (url: string): string => {
  try { return new URL(url).origin; } catch { return url; }
};

/** A saved key belongs to the server it was entered for, so a different host needs the key again. */
async function forgetKeyIfMoved(url: string): Promise<void> {
  const { baseUrl, credentialId } = settings.value.providers.compatible;
  if (!credentialId || baseUrl === '' || originOf(baseUrl) === originOf(url)) return;
  updateSettings((s) => ({ ...s, providers: { ...s.providers, compatible: { ...s.providers.compatible, credentialId: undefined } } }));
  await removeToken(credentialId);
}

export async function saveEndpoint(kind: 'ollama' | 'compatible', url: string): Promise<void> {
  if (kind === 'compatible') await forgetKeyIfMoved(url);
  updateSettings((s) => ({
    ...s,
    providers: kind === 'ollama'
      ? { ...s.providers, ollama: { ...s.providers.ollama, endpoint: url } }
      : { ...s.providers, compatible: { ...s.providers.compatible, baseUrl: url } },
  }));
  await checkProvider(kind);
  ensureDefaultModel();
}


export async function setLocalOnly(on: boolean): Promise<void> {
  updateSettings((s) => ({ ...s, localOnly: on }));
  await checkAllProviders();
}

export async function addManualModel(kind: ProviderKind, model: string): Promise<void> {
  updateSettings((s) => ({ ...s, providers: { ...s.providers, [kind]: { ...s.providers[kind], manualModels: [...new Set([...s.providers[kind].manualModels, model])] } } }));
  await checkProvider(kind);
}

export async function removeManualModel(kind: ProviderKind, model: string): Promise<void> {
  updateSettings((s) => ({ ...s, providers: { ...s.providers, [kind]: { ...s.providers[kind], manualModels: s.providers[kind].manualModels.filter((m) => m !== model) } } }));
  await checkProvider(kind);
  ensureDefaultModel();
}

export async function setAllowedProviders(allowed: readonly ProviderKind[] | null): Promise<void> {
  updateSettings((s) => ({ ...s, allowedProviders: allowed ? [...allowed] : null }));
  await checkAllProviders();
}

/** Asks the provider whether this exact model is usable with the saved key. */
export async function checkModelReachable(kind: ProviderKind, model: string): Promise<void> {
  await companion('provider.check', { provider: providerRef(kind, settings.value), model }, z.object({ reachable: z.literal(true) }), { apiKeyId: credentialFor(kind, settings.value) });
}
