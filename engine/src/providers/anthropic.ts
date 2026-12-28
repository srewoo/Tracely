import { config } from '../platform/config';
import Anthropic from '@anthropic-ai/sdk';
import { TracelyError, type ProviderModel, type ProviderRef } from '@tracely/shared';
import { parseModelJson, requireKey, schemaInstruction, type ChatRequest, type ProviderAdapter } from './types';

const MAX_OUTPUT_TOKENS = 16_000;

function client(ref: ProviderRef, apiKey: string | undefined): Anthropic {
  const baseURL = config.allowBaseOverride ? ref.baseUrl : undefined;
  return new Anthropic({ apiKey: requireKey(apiKey, 'Anthropic'), timeout: 300_000, maxRetries: 2, fetchOptions: { redirect: 'error', credentials: 'omit' },
    // Meant for web pages, where visitors could read the key. Here the key is the user's own and stays in their browser.
    dangerouslyAllowBrowser: true, ...(baseURL ? { baseURL } : {}) });
}

function toTracelyError(err: unknown, signal?: AbortSignal): unknown {
  if (err instanceof TracelyError) return err;
  if (signal?.aborted) return new TracelyError('CANCELLED');
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new TracelyError('PROVIDER_AUTH');
  if (err instanceof Anthropic.RateLimitError) return new TracelyError('RATE_LIMITED');
  if (err instanceof Anthropic.NotFoundError) return new TracelyError('MODEL_MISSING');
  if (err instanceof Anthropic.BadRequestError) {
    return /prompt is too long|context/i.test(err.message)
      ? new TracelyError('CONTEXT_LIMIT')
      : new TracelyError('PROVIDER_REJECTED', `Anthropic rejected the request: ${err.message.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
  if (err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.InternalServerError) return new TracelyError('PROVIDER_UNREACHABLE');
  if (err instanceof Anthropic.APIError) return new TracelyError('PROVIDER_UNREACHABLE', `Anthropic returned HTTP ${err.status ?? '?'}.`);
  return err;
}

async function listModels(ref: ProviderRef, apiKey?: string): Promise<ProviderModel[]> {
  const models: ProviderModel[] = [];
  try {
    for await (const m of client(ref, apiKey).models.list()) {
      models.push({ name: m.id, ...(m.max_input_tokens ? { contextLength: m.max_input_tokens } : {}) });
    }
  } catch (err) {
    throw toTracelyError(err);
  }
  return models;
}

async function contextLength(ref: ProviderRef, model: string, apiKey?: string): Promise<number | undefined> {
  try {
    return (await client(ref, apiKey).models.retrieve(model)).max_input_tokens ?? undefined;
  } catch (err) {
    throw toTracelyError(err);
  }
}

async function create(c: Anthropic, req: ChatRequest, structured: boolean): Promise<Anthropic.Message> {
  return c.messages.create({
    model: req.model,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: structured ? req.system : req.system + schemaInstruction(req.schema),
    messages: [{ role: 'user', content: req.user }],
    ...(structured ? { output_config: { format: { type: 'json_schema', schema: { ...req.schema } } } } : {}),
  }, req.signal ? { signal: req.signal } : {});
}

async function chatJson(ref: ProviderRef, req: ChatRequest, apiKey?: string): Promise<unknown> {
  const c = client(ref, apiKey);
  let response: Anthropic.Message;
  try {
    response = await create(c, req, true);
  } catch (err) {
    // Structured outputs aren't available on every Claude model; fall back to prompt-only JSON.
    if (!(err instanceof Anthropic.BadRequestError)) throw toTracelyError(err, req.signal);
    response = await create(c, req, false).catch((retryErr: unknown) => { throw toTracelyError(retryErr, req.signal); });
  }
  if (response.stop_reason === 'refusal') throw new TracelyError('MODEL_REFUSED');
  if (response.stop_reason === 'max_tokens') throw new TracelyError('MODEL_OUTPUT_INVALID', 'The model ran out of output tokens.');
  const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  return parseModelJson(text);
}

export const anthropicAdapter: ProviderAdapter = {
  listModels,
  contextLength,
  chatJson,
  checkModel: async (ref, model, apiKey) => { await contextLength(ref, model, apiKey); },
};
