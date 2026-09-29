import {
  DEFAULT_BASE_URLS, TracelyError, contextWindow, isLocalProvider, type Finding, type ProviderRef, type RepoRecord, type RunStart,
} from '@tracely/shared';
import { cachedMap } from '../analysis/map';
import { log } from '../log';
import { baseUrlFor } from '../providers/http';
import { adapterFor } from '../providers/index';
import { localBase } from '../providers/ollama';
import { getRun } from '../store/runs';
import { mapHints } from './hints';
import { OUTPUT_SCHEMA, buildUserPrompt, systemPrompt } from './prompt';
import { sanitizeForPrompt, type Sanitized } from './sanitize';
import { normalizeOutput, type Normalized } from './validate';
import { estimateTokens, type FileWindow } from './windows';

export interface ModelRequest {
  readonly model: string;
  readonly provider: ProviderRef;
  readonly apiKey?: string | undefined;
  readonly allowRemote?: boolean | undefined;
  readonly maxRequestTokens?: number | undefined;
}

/** Validates the provider up front, and refuses to send code off the machine without explicit consent. */
export function checkProvider(input: ModelRequest): void {
  if (input.provider.kind === 'ollama') localBase(input.provider.baseUrl ?? DEFAULT_BASE_URLS.ollama ?? '');
  else if (input.provider.kind !== 'anthropic') baseUrlFor(input.provider); // The Anthropic SDK owns its endpoint.
  if (!isLocalProvider(input.provider) && input.allowRemote !== true) throw new TracelyError('REMOTE_NOT_ALLOWED');
}

/** The context window to fill for one request (see contextWindow in @tracely/shared). */
export async function contextBudget(input: ModelRequest): Promise<number> {
  const reported = await adapterFor(input.provider.kind).contextLength(input.provider, input.model, input.apiKey);
  return contextWindow({ kind: input.provider.kind, model: input.model, local: isLocalProvider(input.provider), reported, maxRequestTokens: input.maxRequestTokens });
}

/** Uses the cached code map if there is one; mapping is never a reason for an analysis to fail. */
async function hintsFor(repo: RepoRecord, windows: readonly FileWindow[]): Promise<string> {
  try {
    const map = await cachedMap(repo.repoId);
    const staticRun = map?.staticRunId ? await getRun(map.staticRunId).catch(() => null) : null;
    return mapHints(map, staticRun, windows);
  } catch (err) {
    log('warn', 'could not read the code map for hints', err);
    return '';
  }
}

async function ask(input: RunStart, safe: Sanitized, hints: string, numCtx: number, onValidating: () => Promise<void>, maxFindings?: number): Promise<Normalized & { promptTokens: number }> {
  const system = systemPrompt(maxFindings);
  const user = buildUserPrompt(safe.symptom, safe.context, safe.windows, hints);
  const adapter = adapterFor(input.provider.kind);
  for (let attempt = 1; ; attempt++) {
    try {
      const request = { model: input.model, system, user, schema: OUTPUT_SCHEMA, numCtx };
      const raw = await adapter.chatJson(input.provider, request, input.apiKey);
      await onValidating();
      return { ...normalizeOutput(raw, safe.windows, safe.context?.runtime), promptTokens: estimateTokens(system + user) };
    } catch (err) {
      const retryable = err instanceof TracelyError && err.code === 'MODEL_OUTPUT_INVALID';
      if (!retryable || attempt >= 2) throw err;
    }
  }
}

/** Redacts, adds map hints, asks the model, and validates what comes back. */
export async function modelPass(
  input: RunStart,
  repo: RepoRecord,
  windows: readonly FileWindow[],
  numCtx: number,
  onValidating: () => Promise<void>,
  /** Scans review many functions at once and may report more than an investigation's likeliest few. */
  maxFindings?: number,
): Promise<Normalized & { promptTokens: number; redactions: number }> {
  const safe = sanitizeForPrompt(input, windows);
  const hints = await hintsFor(repo, safe.windows);
  const result = await ask(input, safe, hints, numCtx, onValidating, maxFindings);
  return { ...result, redactions: safe.redactions };
}
