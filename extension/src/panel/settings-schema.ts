import { z } from 'zod';
import { DEFAULT_BASE_URLS, ProviderKindSchema, isLocalProvider, parseRemoteUrl, type GitHostKind, type ProviderKind, type ProviderRef, DEFAULT_MAX_REQUEST_TOKENS, DEFAULT_MAX_SCAN_TOKENS } from '@tracely/shared';

/** Global settings, shared by every repository. Secrets are never stored here; only vault credential ids. */
const Manual = z.array(z.string().min(1).max(200)).max(20).default([]);
const KeyOnly = z.object({ credentialId: z.string().optional(), manualModels: Manual }).prefault({});

export const ProviderSettingsSchema = z.object({
  ollama: z.object({ endpoint: z.string().url(), manualModels: Manual }).prefault({ endpoint: DEFAULT_BASE_URLS.ollama ?? 'http://127.0.0.1:11434' }),
  anthropic: KeyOnly,
  openai: KeyOnly,
  gemini: KeyOnly,
  xai: KeyOnly,
  compatible: z.object({ baseUrl: z.string().default(''), credentialId: z.string().optional(), manualModels: Manual }).prefault({}),
});
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>;

export const ModelChoiceSchema = z.object({ provider: ProviderKindSchema, model: z.string().min(1) });
export type ModelChoice = z.infer<typeof ModelChoiceSchema>;

const HOST = /^[a-z0-9.-]+(:\d+)?$/i;

export const GitSettingsSchema = z.object({
  github: z.object({ credentialId: z.string().optional(), account: z.string().optional() }).prefault({}),
  bitbucket: z.object({ credentialId: z.string().optional(), account: z.string().optional() }).prefault({}),
  gitlab: z.object({
    host: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/i).default('gitlab.com'),
    credentialId: z.string().optional(),
    account: z.string().optional(),
  }).prefault({}),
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
}).prefault({});
export type JiraSettings = z.infer<typeof JiraSettingsSchema>;

export const SettingsSchema = z.object({
  editor: z.enum(['vscode', 'cursor', 'antigravity', 'jetbrains', 'claude-code']).default('vscode'),
  defaultModel: ModelChoiceSchema.nullable().default(null),
  providers: ProviderSettingsSchema.prefault({}),
  git: GitSettingsSchema.prefault({}),
  jira: JiraSettingsSchema,
  /** repoId → providers the user agreed to send that repository's code to. */
  consents: z.record(z.string(), z.array(ProviderKindSchema)).default({}),
  detectRepos: z.boolean().default(false),
  detectIssues: z.boolean().default(false),
  captureLocalhost: z.boolean().default(false),
  /** A self-hosted Sentry, e.g. sentry.acme.internal, for issue-page detection. Host only. */
  sentryHost: z.string().regex(HOST).optional(),
  /** Blocks every remote provider: nothing leaves this machine. */
  localOnly: z.boolean().default(false),
  /** When set, only these providers may be used. */
  allowedProviders: z.array(ProviderKindSchema).nullable().default(null),
  autoCleanup: z.boolean().default(false),
  /** repoId → where the user says that repository is on this computer. Only used to build editor links. */
  diskPaths: z.record(z.string(), z.string().max(4096)).default({}),
  analysis: z.object({
    maxLines: z.number().int().min(1000).max(5_000_000).default(250_000),
    maxMinutes: z.number().int().min(1).max(120).default(15),
    /** Most tokens one model request may carry; the model's own context limit applies too. */
    maxRequestTokens: z.number().int().min(4096).max(2_000_000).default(DEFAULT_MAX_REQUEST_TOKENS),
    /** Most tokens a scan's model review may send in total, across all its requests. */
    maxScanTokens: z.number().int().min(4096).max(50_000_000).default(DEFAULT_MAX_SCAN_TOKENS),
    /** A different model for the second review only; null uses the analysis model. */
    reviewModel: ModelChoiceSchema.nullable().default(null),
  }).prefault({}),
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

/** Which saved Git token a remote URL should use: by host, with GitLab at its configured (possibly self-managed) host. */
export function gitHostFor(url: string | undefined, s: Settings): GitHostKind | null {
  if (!url) return null;
  // The engine's parser, so both agree on the host the token goes to.
  const host = parseRemoteUrl(url)?.host;
  if (!host) return null;
  if (host === 'github.com') return 'github';
  if (host === 'bitbucket.org') return 'bitbucket';
  if (host === s.git.gitlab.host.toLowerCase()) return 'gitlab';
  return null;
}

export function gitTokenFor(url: string | undefined, s: Settings): string | undefined {
  const kind = gitHostFor(url, s);
  return kind ? s.git[kind].credentialId : undefined;
}

/** Self-managed hosts the browser-context features should recognize, from the user's own settings. */
export function customHosts(s: Settings): { readonly gitlab?: string; readonly jira?: string; readonly sentry?: string } {
  const gitlab = s.git.gitlab.host.toLowerCase();
  return {
    ...(gitlab !== 'gitlab.com' ? { gitlab } : {}),
    ...(s.jira.site && !s.jira.site.toLowerCase().endsWith('.atlassian.net') ? { jira: s.jira.site.toLowerCase() } : {}),
    ...(s.sentryHost ? { sentry: s.sentryHost.toLowerCase() } : {}),
  };
}

/** The second-review model to send with an analysis, when it differs from the analysis model. */
export function reviewChoice(choice: ModelChoice | null, s: Settings): ModelChoice | null {
  const review = s.analysis.reviewModel;
  if (!choice || !review || choiceKey(review) === choiceKey(choice)) return null;
  return review;
}

/** The payload and key for the review model, for scan.start and run.start. */
export function reviewPayload(review: ModelChoice | null, s: Settings): { reviewModel?: { name: string; provider: ProviderRef; allowRemote?: true }; reviewApiKeyId?: string } {
  if (!review) return {};
  const provider = providerRef(review.provider, s);
  const remote = !isLocalProvider(provider, review.model);
  const keyId = credentialFor(review.provider, s);
  return { reviewModel: { name: review.model, provider, ...(remote ? { allowRemote: true as const } : {}) }, ...(keyId ? { reviewApiKeyId: keyId } : {}) };
}
