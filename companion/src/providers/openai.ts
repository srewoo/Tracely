import { z } from 'zod';
import { TracelyError, type ProviderModel, type ProviderRef } from '@tracely/shared';
import { HttpStatusError, baseUrlFor, requestJson } from './http';
import { parseModelJson, schemaInstruction, type ChatRequest, type ProviderAdapter } from './types';

// Serves OpenAI, xAI Grok, and any OpenAI-compatible server (LM Studio, vLLM, OpenRouter…).
const ModelsSchema = z.object({ data: z.array(z.object({ id: z.string() })) });
const ChatSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({ content: z.string().nullable().optional(), refusal: z.string().nullable().optional() }),
  })).min(1),
});

const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/;
const NOT_CHAT = /(audio|realtime|tts|transcribe|image|embedding|search|moderation|dall-e|whisper)/;
const MAX_OUTPUT_TOKENS = 8192;

const authHeaders = (apiKey?: string): Record<string, string> => (apiKey ? { authorization: `Bearer ${apiKey}` } : {});

function isChatModel(ref: ProviderRef, id: string): boolean {
  if (ref.kind !== 'openai') return true;
  return OPENAI_CHAT.test(id) && !NOT_CHAT.test(id);
}

async function listModels(ref: ProviderRef, apiKey?: string): Promise<ProviderModel[]> {
  if (ref.kind !== 'compatible' && !apiKey) throw new TracelyError('PROVIDER_AUTH', 'Add an API key in Settings.');
  const raw = await requestJson(`${baseUrlFor(ref)}/models`, { headers: authHeaders(apiKey), timeoutMs: 15_000 });
  const parsed = ModelsSchema.safeParse(raw);
  if (!parsed.success) throw new TracelyError('PROVIDER_UNREACHABLE', 'The provider returned an unexpected model list.');
  return parsed.data.data
    .map((m) => m.id)
    .filter((id) => isChatModel(ref, id))
    .sort()
    .map((name) => ({ name }));
}

function body(req: ChatRequest, structured: boolean): Record<string, unknown> {
  return {
    model: req.model,
    max_completion_tokens: MAX_OUTPUT_TOKENS,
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
    body: body(req, structured),
    headers: authHeaders(apiKey),
    timeoutMs: 300_000,
    retry: true,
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
      throw retryErr instanceof HttpStatusError ? new TracelyError('BAD_REQUEST', 'The provider rejected the request.') : retryErr;
    });
  }
  const reply = ChatSchema.safeParse(raw);
  if (!reply.success) throw new TracelyError('MODEL_OUTPUT_INVALID');
  const choice = reply.data.choices[0];
  if (choice?.finish_reason === 'content_filter' || choice?.message.refusal) throw new TracelyError('MODEL_REFUSED');
  if (!choice?.message.content) throw new TracelyError('MODEL_OUTPUT_INVALID');
  return parseModelJson(choice.message.content);
}

/** Uses GET /models/{id} where supported, falling back to the model list for servers without it. */
async function checkModel(ref: ProviderRef, model: string, apiKey?: string): Promise<void> {
  try {
    await requestJson(`${baseUrlFor(ref)}/models/${encodeURIComponent(model)}`, { headers: authHeaders(apiKey), timeoutMs: 15_000 });
  } catch (err) {
    if (err instanceof TracelyError && err.code === 'PROVIDER_AUTH') throw err;
    const models = await listModels(ref, apiKey);
    if (!models.some((m) => m.name === model)) throw new TracelyError('MODEL_MISSING');
  }
}

export const openaiAdapter: ProviderAdapter = {
  checkModel,
  listModels,
  contextLength: async () => undefined, // Not exposed by the OpenAI-style models API.
  chatJson,
};
