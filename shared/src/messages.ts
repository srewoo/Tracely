import { z } from 'zod';
import { RunContextSchema, StageSchema } from './analysis';
import { ScanChecksSchema, ScanScopeSchema } from './checks';
import { ErrorPayloadSchema } from './errors';
import { ProviderRefSchema } from './providers';

export const EnvelopeSchema = z.object({
  id: z.string(),
  type: z.string().min(1),
  payload: z.unknown(),
  part: z.number().int().nonnegative().optional(),
  parts: z.number().int().positive().optional(),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

export const RepoIdSchema = z.string().regex(/^[a-f0-9]{12}$/);
const TokenSchema = z.string().min(1).max(4096).optional();

export const RepoConnectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('folder'), path: z.string().min(1).max(4096) }),
  z.object({
    kind: z.literal('clone'),
    url: z.string().min(1).max(2048),
    ref: z.string().min(1).max(255).optional(),
    token: TokenSchema,
    tokenId: z.string().uuid().optional(),
  }),
]);
export type RepoConnect = z.infer<typeof RepoConnectSchema>;

/** An optional, usually stronger model for the second review only (the skeptic pass). */
export const ReviewModelSchema = z.object({
  name: z.string().min(1).max(200),
  provider: ProviderRefSchema,
  apiKey: z.string().min(1).max(4096).optional(),
  allowRemote: z.boolean().optional(),
});
export type ReviewModel = z.infer<typeof ReviewModelSchema>;

export const RunStartSchema = z.object({
  repoId: RepoIdSchema,
  symptom: z.string().trim().min(1).max(16384),
  context: RunContextSchema.optional(),
  model: z.string().min(1).max(200),
  provider: ProviderRefSchema,
  apiKey: z.string().min(1).max(4096).optional(),
  allowRemote: z.boolean().optional(),
  token: TokenSchema,
  includeLocalChanges: z.boolean().optional(),
  /** The user's per-request token limit (Settings → Analysis). */
  maxRequestTokens: z.number().int().min(4096).max(2_000_000).optional(),
  reviewModel: ReviewModelSchema.optional(),
});
export type RunStart = z.infer<typeof RunStartSchema>;

const RepoWithTokenSchema = z.object({ repoId: RepoIdSchema, token: TokenSchema });

const JiraAuthSchema = z.object({
  site: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/i).max(255),
  email: z.string().email().max(255).optional(),
  token: z.string().min(1).max(4096),
  apiBase: z.string().url().optional(),
});

export const CompanionRequests = {
  hello: z.object({ extVersion: z.string() }),
  'repo.list': z.object({}),
  'repo.connect': RepoConnectSchema,
  'repo.status': RepoWithTokenSchema,
  'repo.refresh': RepoWithTokenSchema,
  'repo.delete': z.object({ repoId: RepoIdSchema }),
  'repo.deepen': z.object({ repoId: RepoIdSchema, token: TokenSchema }),
  'repo.link': z.object({ repoId: RepoIdSchema, path: z.string().min(1).max(4096).nullable() }),
  'repo.cleanup': z.object({ olderThanDays: z.number().int().min(1).max(3650), dryRun: z.boolean() }),
  'provider.check': z.object({ provider: ProviderRefSchema, model: z.string().min(1).max(200), apiKey: z.string().min(1).max(4096).optional() }),
  'provider.models': z.object({ provider: ProviderRefSchema, apiKey: z.string().min(1).max(4096).optional() }),
  'repo.map': z.object({ repoId: RepoIdSchema, token: TokenSchema, force: z.boolean().optional() }),
  'scan.estimate': z.object({
    repoId: RepoIdSchema, scope: ScanScopeSchema, token: TokenSchema,
    /** With a model: also count files in scope this model (and review model) already reviewed, unchanged since. */
    reviewedBy: z.object({ model: z.string().min(1).max(200), reviewModel: z.string().min(1).max(200).optional() }).optional(),
  }),
  'scan.start': z.object({
    repoId: RepoIdSchema,
    scope: ScanScopeSchema,
    maxMinutes: z.number().int().min(1).max(120),
    maxRequestTokens: z.number().int().min(4096).max(2_000_000).optional(),
    /** Total tokens the model review may send across all batches. */
    maxScanTokens: z.number().int().min(4096).max(50_000_000).optional(),
    model: z.object({ name: z.string().min(1).max(200), provider: ProviderRefSchema, apiKey: z.string().min(1).max(4096).optional(), allowRemote: z.boolean().optional() }).optional(),
    reviewModel: ReviewModelSchema.optional(),
    token: TokenSchema,
    checks: ScanChecksSchema.optional(),
    /** Skip files this model already reviewed and that have not changed since, reusing that review's findings. */
    reuse: z.boolean().optional(),
  }),
  'tests.plan': z.object({ repoId: RepoIdSchema, testFile: z.string().min(1).max(1024) }),
  'tests.run': z.object({
    repoId: RepoIdSchema,
    testFile: z.string().min(1).max(1024),
    /** The user saw the command and working directory and chose to run it. */
    confirmed: z.literal(true),
    /** The user's per-run choice to let a sandboxed test use the network. */
    allowNetwork: z.boolean().optional(),
    runId: z.string().regex(/^[\w-]{1,64}$/).optional(),
    findingId: z.string().min(1).max(64).optional(),
  }),
  'tests.draft': z.object({
    runId: z.string().regex(/^[\w-]{1,64}$/),
    findingId: z.string().min(1).max(64),
    model: z.string().min(1).max(200),
    provider: ProviderRefSchema,
    apiKey: z.string().min(1).max(4096).optional(),
    allowRemote: z.boolean().optional(),
  }),
  'fix.draft': z.object({
    runId: z.string().regex(/^[\w-]{1,64}$/),
    findingId: z.string().min(1).max(64),
    model: z.string().min(1).max(200),
    provider: ProviderRefSchema,
    apiKey: z.string().min(1).max(4096).optional(),
    allowRemote: z.boolean().optional(),
  }).strict(),
  /** Applies the companion's own stored draft. It takes no patch text. */
  'fix.apply': z.object({
    runId: z.string().regex(/^[\w-]{1,64}$/),
    findingId: z.string().min(1).max(64),
    draftId: z.string().regex(/^[a-f0-9]{64}$/),
    /** The user saw the target folder and files and chose to apply. */
    confirmed: z.literal(true),
  }).strict(),
  'git.check': z.object({
    kind: z.enum(['github', 'gitlab', 'bitbucket']),
    host: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/i).max(255),
    token: z.string().min(1).max(4096),
    apiBase: z.string().url().optional(),
  }),
  'jira.check': JiraAuthSchema,
  'jira.create': JiraAuthSchema.extend({
    projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{0,49}$/),
    issueType: z.string().trim().min(1).max(60),
    summary: z.string().trim().min(1).max(255),
    description: z.string().max(32_000),
  }),
  'run.start': RunStartSchema,
  /** Stops a running investigation or scan. A scan keeps what its model review found so far. */
  'run.cancel': z.object({ runId: z.string().regex(/^[\w-]{1,64}$/) }),
  'runs.list': z.object({ repoId: RepoIdSchema }),
  /** Verdict-based quality per model, for one repository or (without repoId) all of them. */
  'quality.summary': z.object({ repoId: RepoIdSchema.optional() }),
  'runs.get': z.object({ runId: z.string().regex(/^[\w-]{1,64}$/) }),
  'finding.review': z.object({
    runId: z.string().regex(/^[\w-]{1,64}$/),
    findingId: z.string().min(1).max(64),
    review: z.object({
      verdict: z.enum(['useful', 'incorrect']).nullable().optional(),
      reason: z.enum(['wrong-trace', 'intended-behavior', 'already-handled']).nullable().optional(),
      status: z.enum(['open', 'investigating', 'fixed', 'dismissed', 'needs-review']).optional(),
      note: z.string().max(4000).optional(),
    }),
  }),
} as const;
export type CompanionRequestType = keyof typeof CompanionRequests;
export type CompanionRequest<T extends CompanionRequestType> = z.infer<(typeof CompanionRequests)[T]>;
export const COMPANION_REQUEST_TYPES = Object.keys(CompanionRequests) as [
  CompanionRequestType,
  ...CompanionRequestType[],
];

export const HelloOkSchema = z.object({ version: z.string(), minExt: z.string() });

export const RepoRecordSchema = z.object({
  repoId: RepoIdSchema,
  source: z.enum(['clone', 'folder']),
  name: z.string(),
  path: z.string(),
  url: z.string().optional(),
  ref: z.string().optional(),
  tokenId: z.string().optional(),
  createdAt: z.string(),
  lastUsedAt: z.string().optional(),
  /** The user's own working copy of a managed clone, used only to read uncommitted changes. */
  localPath: z.string().optional(),
});
export type RepoRecord = z.infer<typeof RepoRecordSchema>;

export const RepoStatusSchema = z.object({
  repoId: RepoIdSchema,
  cloned: z.boolean(),
  sha: z.string().nullable(),
  ref: z.string().nullable(),
  fresh: z.boolean().nullable(),
  sizeBytes: z.number().nonnegative(),
  updatedAt: z.string().nullable(),
  /** Commits fetched so far in a shallow clone. */
  depth: z.number().int().nonnegative().optional(),
  /** false when the working tree changed since the code map was built. */
  mapFresh: z.boolean().optional(),
  pinned: z.boolean().optional(),
});
export type RepoStatus = z.infer<typeof RepoStatusSchema>;

export const ProviderModelSchema = z.object({
  name: z.string(),
  sizeBytes: z.number().nonnegative().optional(),
  contextLength: z.number().int().positive().optional(),
});
export type ProviderModel = z.infer<typeof ProviderModelSchema>;

export const RunStartedSchema = z.object({ runId: z.string() });
export const RunProgressSchema = z.object({
  runId: z.string(),
  stage: StageSchema,
  filesScanned: z.number().int().nonnegative(),
});
export type RunProgress = z.infer<typeof RunProgressSchema>;
export const RunFinishedSchema = z.object({ runId: z.string(), error: ErrorPayloadSchema.optional() });

export const GitHostKindSchema = z.enum(['github', 'gitlab', 'bitbucket']);
export type GitHostKind = z.infer<typeof GitHostKindSchema>;
export const GitCheckOkSchema = z.object({ account: z.string() });
export const JiraCreatedSchema = z.object({ key: z.string(), url: z.string().url() });
