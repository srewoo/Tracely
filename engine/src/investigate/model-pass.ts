import {
  DEFAULT_BASE_URLS, TracelyError, contextWindow, isLocalProvider, type ProviderRef, type RepoRecord, type ReviewModel, type RunStart,
} from '@tracely/shared';
import type { Cancellable } from '../cancel';
import { cachedMap } from '../analysis/map';
import { log } from '../log';
import { baseUrlFor } from '../providers/http';
import { adapterFor } from '../providers/index';
import { localBase } from '../providers/ollama';
import { getRun } from '../store/runs';
import { mapHints } from './hints';
import { rejectedFeedback } from './feedback';
import { OUTPUT_SCHEMA, buildUserPrompt, systemPrompt } from './prompt';
import { sanitizeForPrompt, type Sanitized } from './sanitize';
import { normalizeOutput, type Normalized } from './validate';
import { estimateTokens, type FileWindow } from './windows';

export interface ModelRequest extends Cancellable {
  readonly model: string;
  readonly provider: ProviderRef;
  readonly apiKey?: string | undefined;
  readonly allowRemote?: boolean | undefined;
  readonly maxRequestTokens?: number | undefined;
}

/** What an analysis asks for, with the signal that stops it. */
export type RunInput = RunStart & Cancellable;

/** Validates the provider up front, and refuses to send code off the machine without explicit consent. */
export function checkProvider(input: ModelRequest): void {
  if (input.provider.kind === 'ollama') localBase(input.provider.baseUrl ?? DEFAULT_BASE_URLS.ollama ?? '');
  else if (input.provider.kind !== 'anthropic') baseUrlFor(input.provider); // The Anthropic SDK owns its endpoint.
  if (!isLocalProvider(input.provider, input.model) && input.allowRemote !== true) throw new TracelyError('REMOTE_NOT_ALLOWED');
}

/** The request the second review sends: the review model when one is set, otherwise the analysis model. */
export function reviewRequest(req: RunInput, review: ReviewModel | undefined): RunInput {
  if (!review) return req;
  return { ...req, model: review.name, provider: review.provider, apiKey: review.apiKey, allowRemote: review.allowRemote };
}

/** Refuses a review model that is misconfigured or remote without consent, before anything runs. */
export function checkReviewModel(review: ReviewModel | undefined): void {
  if (review) checkProvider({ model: review.name, provider: review.provider, apiKey: review.apiKey, allowRemote: review.allowRemote });
}

/** The context window to fill for one request (see contextWindow in @tracely/shared). */
export async function contextBudget(input: ModelRequest): Promise<number> {
  const reported = await adapterFor(input.provider.kind).contextLength(input.provider, input.model, input.apiKey);
  return contextWindow({ kind: input.provider.kind, model: input.model, local: isLocalProvider(input.provider, input.model), reported, maxRequestTokens: input.maxRequestTokens });
}

/**
 * Map facts for these files, then what people already rejected on this repository. Neither is ever a
 * reason for an analysis to fail.
 */
async function hintsFor(repo: RepoRecord, windows: readonly FileWindow[]): Promise<string> {
  let map = '';
  try {
    const cached = await cachedMap(repo.repoId);
    const staticRun = cached?.staticRunId ? await getRun(cached.staticRunId).catch(() => null) : null;
    map = mapHints(cached, staticRun, windows);
  } catch (err) {
    log('warn', 'could not read the code map for hints', err);
  }
  const rejected = await rejectedFeedback(repo, new Set(windows.map((w) => w.file))).catch((err: unknown) => {
    log('warn', 'could not read rejected findings for feedback', err);
    return '';
  });
  return [map, rejected].filter(Boolean).join('\n\n');
}

export interface PassOptions {
  /** Scans review many functions at once and may report more than an investigation's likeliest few. */
  readonly maxFindings?: number;
  readonly thorough?: boolean;
}

async function ask(input: RunInput, safe: Sanitized, hints: string, numCtx: number, onValidating: () => Promise<void>, { maxFindings, thorough }: PassOptions): Promise<Normalized & { promptTokens: number }> {
  const system = systemPrompt(maxFindings);
  const user = buildUserPrompt(safe.symptom, safe.context, safe.windows, hints);
  const adapter = adapterFor(input.provider.kind);
  for (let attempt = 1; ; attempt++) {
    try {
      const request = { model: input.model, system, user, schema: OUTPUT_SCHEMA, numCtx, thorough, signal: input.signal };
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
  input: RunInput,
  repo: RepoRecord,
  windows: readonly FileWindow[],
  numCtx: number,
  onValidating: () => Promise<void>,
  options: PassOptions = {},
): Promise<Normalized & { promptTokens: number; redactions: number }> {
  const safe = sanitizeForPrompt(input, windows);
  const hints = await hintsFor(repo, safe.windows);
  const result = await ask(input, safe, hints, numCtx, onValidating, options);
  return { ...result, redactions: safe.redactions };
}
