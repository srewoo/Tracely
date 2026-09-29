import { effect } from '@preact/signals';
import { z } from 'zod';
import type { ProviderKind } from '@tracely/shared';
import { SettingsSchema, type ModelChoice, type Settings } from '../settings-schema';
import { settings } from '../state';
import { reportError } from './errors';

const STORAGE_KEY = 'settings';
const LegacyPrefsSchema = z.object({ endpoint: z.string().url(), model: z.string().nullable(), editor: z.enum(['vscode', 'cursor']) });

let loaded = false;

/** Slice 1 kept endpoint, model, and editor in localStorage; carry them over once. */
function legacySettings(): Partial<Settings> {
  try {
    const raw = localStorage.getItem('tracely.prefs');
    const legacy = raw ? LegacyPrefsSchema.safeParse(JSON.parse(raw)) : null;
    if (!legacy?.success) return {};
    localStorage.removeItem('tracely.prefs');
    const { endpoint, model, editor } = legacy.data;
    return { editor, providers: SettingsSchema.shape.providers.parse({ ollama: { endpoint } }), defaultModel: model ? { provider: 'ollama', model } : null };
  } catch {
    return {};
  }
}

export async function loadSettings(): Promise<void> {
  const stored: Record<string, unknown> = await chrome.storage.local.get(STORAGE_KEY);
  const parsed = SettingsSchema.safeParse(stored[STORAGE_KEY] ?? legacySettings());
  settings.value = parsed.success ? parsed.data : SettingsSchema.parse({});
  loaded = true;
}

// Persist every change after the first load, so defaults never overwrite saved settings.
effect(() => {
  const value = settings.value;
  if (loaded) chrome.storage.local.set({ [STORAGE_KEY]: value }).catch(reportError);
});

export function updateSettings(patch: (current: Settings) => Settings): void {
  settings.value = patch(settings.value);
}

export function setDefaultModel(choice: ModelChoice | null): void {
  updateSettings((s) => ({ ...s, defaultModel: choice }));
}

export const hasConsent = (repoId: string, provider: ProviderKind): boolean =>
  settings.value.consents[repoId]?.includes(provider) ?? false;

export function recordConsent(repoId: string, provider: ProviderKind): void {
  if (hasConsent(repoId, provider)) return;
  updateSettings((s) => ({ ...s, consents: { ...s.consents, [repoId]: [...(s.consents[repoId] ?? []), provider] } }));
}
