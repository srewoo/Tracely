import { z } from 'zod';
import { TracelyError, type ProviderModel, type ProviderRef } from '@tracely/shared';
import { log } from '../log';
import { HttpStatusError, baseUrlFor, providerError, requestJson } from './http';
import { parseModelJson, schemaInstruction, type ChatRequest, type ProviderAdapter } from './types';

// Serves OpenAI, xAI Grok, and any OpenAI-compatible server (LM Studio, vLLM, OpenRouter…).
const ModelsSchema = z.object({ data: z.array(z.object({ id: z.string() })) });
const ChatSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({ content: z.string().nullable().optional(), refusal: z.string().nullable().optional() }),
  })).min(1),
});

// What the provider billed. Optional throughout: compatible servers may leave it out or report part of it.
const UsageSchema = z.object({
  usage: z.object({
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    prompt_tokens_details: z.object({ cached_tokens: z.number().nullish(), cache_write_tokens: z.number().nullish() }).nullish(),
    completion_tokens_details: z.object({ reasoning_tokens: z.number().nullish() }).nullish(),
  }),
});

/** Logs the billed token counts, never any content. Called before the reply is validated: a rejected reply is billed too. */
function logUsage(model: string, raw: unknown): void {
  const parsed = UsageSchema.safeParse(raw);
  if (!parsed.success) return;
  const u = parsed.data.usage;
  log('info', 'model usage', {
    model, input: u.prompt_tokens, cached: u.prompt_tokens_details?.cached_tokens ?? 0, cacheWrite: u.prompt_tokens_details?.cache_write_tokens ?? 0,
    output: u.completion_tokens, reasoning: u.completion_tokens_details?.reasoning_tokens ?? 0,
  });
}

const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/;
const NOT_CHAT = /(audio|realtime|tts|transcribe|image|embedding|search|moderation|dall-e|whisper)/;
const MAX_OUTPUT_TOKENS = 8192;
/** OpenAI models that reason before answering. The reasoning counts against the output limit, so they get more room. */
const REASONING = /^(gpt-5|o\d)/;
const REASONING_OUTPUT_TOKENS = 32_000;

const authHeaders = (apiKey?: string): Record<string, string> => (apiKey ? { authorization: `Bearer ${apiKey}` } : {});

/** Rethrows a 400/422 as a readable provider error; anything else unchanged. */
function asProviderError(err: unknown): never {
  throw err instanceof HttpStatusError ? providerError(err) : err;
}

function isChatModel(ref: ProviderRef, id: string): boolean {
  if (ref.kind !== 'openai') return true;
  return OPENAI_CHAT.test(id) && !NOT_CHAT.test(id);
}

async function listModels(ref: ProviderRef, apiKey?: string): Promise<ProviderModel[]> {
  if (ref.kind !== 'compatible' && !apiKey) throw new TracelyError('PROVIDER_AUTH', 'Add an API key in Settings.');
  const raw = await requestJson(`${baseUrlFor(ref)}/models`, { headers: authHeaders(apiKey), timeoutMs: 15_000 }).catch(asProviderError);
  const parsed = ModelsSchema.safeParse(raw);
  if (!parsed.success) throw new TracelyError('PROVIDER_UNREACHABLE', 'The provider returned an unexpected model list.');
  return parsed.data.data
    .map((m) => m.id)
    .filter((id) => isChatModel(ref, id))
    .sort()
    .map((name) => ({ name }));
}

function body(ref: ProviderRef, req: ChatRequest, structured: boolean): Record<string, unknown> {
  const reasons = ref.kind === 'openai' && REASONING.test(req.model);
  return {
    model: req.model,
    max_completion_tokens: reasons ? REASONING_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS,
    // Left out of the fallback request too: the setting may be what the model rejected.
    ...(reasons && req.thorough && structured ? { reasoning_effort: 'high' } : {}),
    messages: [
      { role: 'system', content: structured ? req.system : req.system + schemaInstruction(req.schema) },
      { role: 'user', content: req.user },
    ],
    ...(structured
      ? { response_format: { type: 'json_schema', json_schema: { name: 'tracely_findings', strict: true, schema: req.schema } } }
      : {}),
  };
}

async function send(ref: ProviderRef, req: ChatRequest, apiKey: string | undefined, structured: boolean): Promise<unknown> {
  return requestJson(`${baseUrlFor(ref)}/chat/completions`, {
    body: body(ref, req, structured),
    headers: authHeaders(apiKey),
    timeoutMs: 300_000,
    retry: true,
    signal: req.signal,
  });
}

async function chatJson(ref: ProviderRef, req: ChatRequest, apiKey?: string): Promise<unknown> {
  let raw: unknown;
  try {
    raw = await send(ref, req, apiKey, true);
  } catch (err) {
    // Some models and servers don't support json_schema output; the prompt carries the schema instead.
    if (!(err instanceof HttpStatusError)) throw err;
    raw = await send(ref, req, apiKey, false).catch((retryErr: unknown) => {
      throw retryErr instanceof HttpStatusError ? providerError(retryErr) : retryErr;
    });
  }
  logUsage(req.model, raw);
  const reply = ChatSchema.safeParse(raw);
  if (!reply.success) throw new TracelyError('MODEL_OUTPUT_INVALID');
  const choice = reply.data.choices[0];
  if (choice?.finish_reason === 'content_filter' || choice?.message.refusal) throw new TracelyError('MODEL_REFUSED');
  if (choice?.finish_reason === 'length') throw new TracelyError('MODEL_OUTPUT_INVALID', 'The model ran out of output tokens.');
  if (!choice?.message.content) throw new TracelyError('MODEL_OUTPUT_INVALID');
  return parseModelJson(choice.message.content);
}

/** Uses GET /models/{id} where supported, falling back to the model list for servers without it. */
const isAuthError = (err: unknown): boolean => err instanceof TracelyError && err.code === 'PROVIDER_AUTH';

/**
 * Gateways (Portkey, LiteLLM, OpenRouter) serve models their list leaves out, such as Portkey's
 * "@provider/model" catalog IDs, so a model missing from the list is tried with a one-token request.
 */
async function checkCompatible(ref: ProviderRef, model: string, apiKey?: string): Promise<void> {
  const listed = await listModels(ref, apiKey).catch((err: unknown) => {
    if (isAuthError(err)) throw err;
    return [];
  });
  if (listed.some((m) => m.name === model)) return;
  await requestJson(`${baseUrlFor(ref)}/chat/completions`, {
    body: { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }, headers: authHeaders(apiKey), timeoutMs: 30_000,
  }).catch(asProviderError);
}

async function checkModel(ref: ProviderRef, model: string, apiKey?: string): Promise<void> {
  try {
    await requestJson(`${baseUrlFor(ref)}/models/${encodeURIComponent(model)}`, { headers: authHeaders(apiKey), timeoutMs: 15_000 });
    return;
  } catch (err) {
    if (isAuthError(err)) throw err;
  }
  if (ref.kind === 'compatible') return checkCompatible(ref, model, apiKey);
  const models = await listModels(ref, apiKey);
  if (!models.some((m) => m.name === model)) throw new TracelyError('MODEL_MISSING');
}

export const openaiAdapter: ProviderAdapter = {
  checkModel,
  listModels,
  contextLength: async () => undefined, // Not exposed by the OpenAI-style models API.
  chatJson,
};
