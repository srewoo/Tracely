import { z } from 'zod';
import { DEFAULT_BASE_URLS, ProviderKindSchema, type GitHostKind, type ProviderKind, type ProviderRef, DEFAULT_MAX_REQUEST_TOKENS, DEFAULT_MAX_SCAN_TOKENS } from '@tracely/shared';
import { normalizeRemote } from '../lib/git-page';

/** Global settings, shared by every repository. Secrets are never stored here; only vault credential ids. */
const Manual = z.array(z.string().min(1).max(200)).max(20).default([]);
const KeyOnly = z.object({ credentialId: z.string().optional(), manualModels: Manual }).default({});

export const ProviderSettingsSchema = z.object({
  ollama: z.object({ endpoint: z.string().url(), manualModels: Manual }).default({ endpoint: DEFAULT_BASE_URLS.ollama ?? 'http://127.0.0.1:11434' }),
  anthropic: KeyOnly,
  openai: KeyOnly,
  gemini: KeyOnly,
  xai: KeyOnly,
  compatible: z.object({ baseUrl: z.string().default(''), credentialId: z.string().optional(), manualModels: Manual }).default({}),
});
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>;

export const ModelChoiceSchema = z.object({ provider: ProviderKindSchema, model: z.string().min(1) });
export type ModelChoice = z.infer<typeof ModelChoiceSchema>;

export const GitSettingsSchema = z.object({
  github: z.object({ credentialId: z.string().optional(), account: z.string().optional() }).default({}),
  gitlab: z.object({
    host: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/i).default('gitlab.com'),
    credentialId: z.string().optional(),
    account: z.string().optional(),
  }).default({}),
});
export type GitSettings = z.infer<typeof GitSettingsSchema>;

export const JiraSettingsSchema = z.object({
  /** Host only, e.g. acme.atlassian.net. */
  site: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/i).optional(),
  /** Jira Cloud account email. Empty for a Data Center personal access token. */
  email: z.string().optional(),
  credentialId: z.string().optional(),
  account: z.string().optional(),
  projectKey: z.string().default(''),
  issueType: z.string().default('Bug'),
}).default({});
export type JiraSettings = z.infer<typeof JiraSettingsSchema>;

export const SettingsSchema = z.object({
  editor: z.enum(['vscode', 'cursor', 'jetbrains']).default('vscode'),
  defaultModel: ModelChoiceSchema.nullable().default(null),
  providers: ProviderSettingsSchema.default({}),
  git: GitSettingsSchema.default({}),
  jira: JiraSettingsSchema,
  /** repoId → providers the user agreed to send that repository's code to. */
  consents: z.record(z.array(ProviderKindSchema)).default({}),
  detectRepos: z.boolean().default(false),
  detectIssues: z.boolean().default(false),
  captureLocalhost: z.boolean().default(false),
  /** Blocks every remote provider: nothing leaves this machine. */
  localOnly: z.boolean().default(false),
  /** When set, only these providers may be used. */
  allowedProviders: z.array(ProviderKindSchema).nullable().default(null),
  autoCleanup: z.boolean().default(false),
  analysis: z.object({
    maxLines: z.number().int().min(1000).max(5_000_000).default(250_000),
    maxMinutes: z.number().int().min(1).max(120).default(15),
    /** Most tokens one model request may carry; the model's own context limit applies too. */
    maxRequestTokens: z.number().int().min(4096).max(2_000_000).default(DEFAULT_MAX_REQUEST_TOKENS),
    /** Most tokens a scan's model review may send in total, across all its requests. */
    maxScanTokens: z.number().int().min(4096).max(50_000_000).default(DEFAULT_MAX_SCAN_TOKENS),
  }).default({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

export const PROVIDER_ORDER: readonly ProviderKind[] = ['ollama', 'anthropic', 'openai', 'gemini', 'xai', 'compatible'];

export const PROVIDER_HOSTS: Readonly<Record<ProviderKind, string>> = {
  ollama: 'localhost',
  anthropic: 'api.anthropic.com',
  openai: 'api.openai.com',
  gemini: 'generativelanguage.googleapis.com',
  xai: 'api.x.ai',
  compatible: 'custom endpoint',
};

export function providerRef(kind: ProviderKind, s: Settings): ProviderRef {
  if (kind === 'ollama') return { kind, baseUrl: s.providers.ollama.endpoint };
  if (kind === 'compatible') return s.providers.compatible.baseUrl ? { kind, baseUrl: s.providers.compatible.baseUrl } : { kind };
  return { kind };
}

export function credentialFor(kind: ProviderKind, s: Settings): string | undefined {
  return kind === 'ollama' ? undefined : s.providers[kind].credentialId;
}

export const needsKey = (kind: ProviderKind): boolean => kind !== 'ollama' && kind !== 'compatible';

export const choiceKey = (c: ModelChoice): string => `${c.provider}::${c.model}`;

export function parseChoiceKey(key: string): ModelChoice | null {
  const [provider, ...rest] = key.split('::');
  const parsed = ModelChoiceSchema.safeParse({ provider, model: rest.join('::') });
  return parsed.success ? parsed.data : null;
}

/** Which saved Git token a remote URL should use: GitHub for github.com, GitLab for the configured GitLab host. */
export function gitHostFor(url: string | undefined, s: Settings): GitHostKind | null {
  if (!url) return null;
  const host = normalizeRemote(url).split('/')[0] ?? '';
  if (host === 'github.com') return 'github';
  if (host === s.git.gitlab.host.toLowerCase()) return 'gitlab';
  return null;
}

export function gitTokenFor(url: string | undefined, s: Settings): string | undefined {
  const kind = gitHostFor(url, s);
  return kind ? s.git[kind].credentialId : undefined;
}
