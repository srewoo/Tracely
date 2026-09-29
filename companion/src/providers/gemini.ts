import { z } from 'zod';
import { TracelyError, type ProviderModel, type ProviderRef } from '@tracely/shared';
import { HttpStatusError, baseUrlFor, requestJson } from './http';
import { parseModelJson, requireKey, schemaInstruction, type ChatRequest, type ProviderAdapter } from './types';

const ModelSchema = z.object({
  name: z.string(),
  inputTokenLimit: z.number().int().positive().optional(),
  supportedGenerationMethods: z.array(z.string()).optional(),
});
const ListSchema = z.object({ models: z.array(ModelSchema).default([]) });
const GenerateSchema = z.object({
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).default([]) }).optional(),
  })).optional(),
});

const REFUSAL_REASONS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);
const keyHeader = (apiKey: string): Record<string, string> => ({ 'x-goog-api-key': apiKey });
const shortName = (name: string): string => name.replace(/^models\//, '');

async function listModels(ref: ProviderRef, apiKey?: string): Promise<ProviderModel[]> {
  const key = requireKey(apiKey, 'Gemini');
  const raw = await requestJson(`${baseUrlFor(ref)}/models?pageSize=1000`, { headers: keyHeader(key), timeoutMs: 15_000 });
  const parsed = ListSchema.safeParse(raw);
  if (!parsed.success) throw new TracelyError('PROVIDER_UNREACHABLE', 'Gemini returned an unexpected model list.');
  return parsed.data.models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => ({ name: shortName(m.name), ...(m.inputTokenLimit ? { contextLength: m.inputTokenLimit } : {}) }));
}

async function contextLength(ref: ProviderRef, model: string, apiKey?: string): Promise<number | undefined> {
  const raw = await requestJson(`${baseUrlFor(ref)}/models/${encodeURIComponent(model)}`, {
    headers: keyHeader(requireKey(apiKey, 'Gemini')),
    timeoutMs: 15_000,
  });
  return ModelSchema.safeParse(raw).data?.inputTokenLimit;
}

async function chatJson(ref: ProviderRef, req: ChatRequest, apiKey?: string): Promise<unknown> {
  const body = {
    systemInstruction: { parts: [{ text: req.system + schemaInstruction(req.schema) }] },
    contents: [{ role: 'user', parts: [{ text: req.user }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 8192 },
  };
  const raw = await requestJson(`${baseUrlFor(ref)}/models/${encodeURIComponent(req.model)}:generateContent`, {
    body,
    headers: keyHeader(requireKey(apiKey, 'Gemini')),
    timeoutMs: 300_000,
    retry: true,
  }).catch((err: unknown) => {
    throw err instanceof HttpStatusError ? new TracelyError('BAD_REQUEST', 'Gemini rejected the request.') : err;
  });
  const reply = GenerateSchema.safeParse(raw);
  if (!reply.success) throw new TracelyError('MODEL_OUTPUT_INVALID');
  if (reply.data.promptFeedback?.blockReason) throw new TracelyError('MODEL_REFUSED');
  const candidate = reply.data.candidates?.[0];
  if (candidate?.finishReason && REFUSAL_REASONS.has(candidate.finishReason)) throw new TracelyError('MODEL_REFUSED');
  const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (!text) throw new TracelyError('MODEL_OUTPUT_INVALID');
  return parseModelJson(text);
}

export const geminiAdapter: ProviderAdapter = {
  listModels,
  contextLength,
  chatJson,
  checkModel: async (ref, model, apiKey) => { await contextLength(ref, model, apiKey); },
};
