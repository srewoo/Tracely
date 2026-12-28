import { computed, effect, signal } from '@preact/signals';
import { z } from 'zod';
import type { ErrorCode, ErrorPayload, ProviderKind, ProviderModel, RepoMap, RepoRecord, RepoStatus, Run, ScanChecks, ScanScope } from '@tracely/shared';
import type { GitPage } from '../lib/git-page';
import type { ContextPage } from '../lib/page-context';
import type { VaultStatus } from '../lib/panel-messages';
import type { Access } from './access';
import { loadPref, savePref } from './prefs';
import { DEFAULT_SETTINGS, PROVIDER_ORDER, type Settings } from './settings-schema';

export type Health =
  | { readonly state: 'checking' }
  | { readonly state: 'ok'; readonly engineId: string }
  | { readonly state: 'error'; readonly code: ErrorCode; readonly message: string };

export type Tab = 'findings' | 'flows' | 'overview';
export type SettingsPage = 'home' | 'providers' | 'git' | 'security' | 'browser' | 'analysis' | 'repositories' | 'editor' | 'about';

export type ProviderStatus =
  | { readonly state: 'unset' }
  | { readonly state: 'off'; readonly reason: 'local-only' | 'not-allowed' }
  | { readonly state: 'checking' }
  | { readonly state: 'ready'; readonly models: readonly ProviderModel[] }
  | { readonly state: 'error'; readonly error: ErrorPayload };

export const health = signal<Health>({ state: 'checking' });
export const notice = signal<ErrorPayload | null>(null);
/** Permission Chrome wants the user to give, waiting for a click in the access bar. */
export const accessNeeded = signal<Access | null>(null);
export const vault = signal<VaultStatus | null>(null);
export const repos = signal<readonly RepoRecord[] | null>(null);
export const activeRepoId = signal<string | null>(loadPref('activeRepo', z.string().nullable(), null));
export const repoStatus = signal<RepoStatus | null>(null);
export const settings = signal<Settings>(DEFAULT_SETTINGS);
export const providerStatus = signal<Readonly<Partial<Record<ProviderKind, ProviderStatus>>>>({});
export const runs = signal<readonly Run[]>([]);
export type MapState = { readonly state: 'idle' } | { readonly state: 'building' } | { readonly state: 'ready'; readonly map: RepoMap } | { readonly state: 'error'; readonly error: ErrorPayload };
export const repoMap = signal<MapState>({ state: 'idle' });
export const openFlow = signal<string | null>(null);
export const activeRunId = signal<string | null>(null);
export const tab = signal<Tab>(loadPref('tab', z.enum(['findings', 'flows', 'overview']), 'overview'));
export const settingsPage = signal<SettingsPage | null>(null);
export const sheetOpen = signal(false);
export const connectOpen = signal(false);
export const connectPrefill = signal<{ readonly url: string; readonly ref?: string } | null>(null);
export const openFinding = signal<string | null>(null);
/** The start screen: no repository open, pick one or connect another. Reached from the logo in the header. */
export const homeOpen = signal(false);
export const activePage = signal<GitPage | null>(null);
export const activeContext = signal<ContextPage | null>(null);
export interface AnalysisPrefill {
  readonly symptom: string;
  readonly context: { readonly route?: string; readonly errorText?: string; readonly steps?: string; readonly runtime?: string; readonly source?: string };
}
export const analysisPrefill = signal<AnalysisPrefill | null>(null);
/** Opens the scan form set up to run an earlier scan again (Rescan). */
export interface ScanPrefill {
  readonly scope: ScanScope;
  readonly checks?: ScanChecks;
  /** Continue: skip files already reviewed and unchanged. False: review everything again. */
  readonly reuse: boolean;
  readonly useModel: boolean;
}
export const scanPrefill = signal<ScanPrefill | null>(null);

export const activeRepo = computed(() => {
  const list = repos.value ?? [];
  return list.find((r) => r.repoId === activeRepoId.value) ?? list[0] ?? null;
});
export const activeRun = computed(() => runs.value.find((r) => r.runId === activeRunId.value) ?? runs.value[0] ?? null);

/** Every model from every provider that answered, in provider order. */
export const readyModels = computed(() =>
  PROVIDER_ORDER.flatMap((provider) => {
    const status = providerStatus.value[provider];
    return status?.state === 'ready' ? status.models.map((model) => ({ provider, model })) : [];
  }));

effect(() => savePref('activeRepo', activeRepoId.value));
effect(() => savePref('tab', tab.value));
