import { z } from 'zod';
import { DEFAULT_BASE_URLS, TracelyError, isCloudModel, type ProviderModel, type ProviderRef } from '@tracely/shared';
import { requestSignal } from '../cancel';
import { log } from '../log';
import type { ProviderAdapter } from './types';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const TagsSchema = z.object({ models: z.array(z.object({ name: z.string(), size: z.number() })) });
// remote_host and remote_model are set for a model that runs on another server, whatever it is named.
const ShowSchema = z.object({ model_info: z.record(z.string(), z.unknown()).optional(), remote_host: z.string().optional(), remote_model: z.string().optional() });
const ChatSchema = z.object({ message: z.object({ content: z.string() }) });

export function localBase(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new TracelyError('BAD_REQUEST', 'The Ollama endpoint is not a valid URL.');
  }
  if (!LOOPBACK.has(url.hostname) || !['http:', 'https:'].includes(url.protocol)) {
    throw new TracelyError('BAD_REQUEST', 'Tracely supports only a local Ollama endpoint (localhost).');
  }
  return url.origin;
}

async function send(url: string, body: unknown, timeoutMs: number, cancel?: AbortSignal): Promise<Response> {
  const signal = requestSignal(timeoutMs, cancel);
  try {
    return await fetch(url, body === undefined
      ? { signal, redirect: 'error', credentials: 'omit' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal, redirect: 'error', credentials: 'omit' });
  } catch (err) {
    if (cancel?.aborted) throw new TracelyError('CANCELLED');
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new TracelyError('OLLAMA_UNREACHABLE', timedOut ? 'Ollama took too long to respond.' : undefined);
  }
}

async function request(url: string, body: unknown, timeoutMs: number, cancel?: AbortSignal): Promise<unknown> {
  const res = await send(url, body, timeoutMs, cancel);
  const text = await res.text().catch(() => {
    if (cancel?.aborted) throw new TracelyError('CANCELLED');
    throw new TracelyError('OLLAMA_UNREACHABLE', 'The connection to Ollama was interrupted.');
  });
  if (res.status === 404 && /not found/i.test(text)) throw new TracelyError('MODEL_MISSING');
  if (!res.ok) {
    if (/context|too long|exceed/i.test(text)) throw new TracelyError('CONTEXT_LIMIT');
    throw new TracelyError('OLLAMA_UNREACHABLE', `Ollama returned HTTP ${res.status}.`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new TracelyError('OLLAMA_UNREACHABLE', 'Ollama returned a response Tracely could not read.');
  }
}

export async function showContextLength(endpoint: string, model: string): Promise<number | undefined> {
  const show = ShowSchema.parse(await request(`${localBase(endpoint)}/api/show`, { model }, 10_000));
  const value = Object.entries(show.model_info ?? {}).find(([key]) => key.endsWith('.context_length'))?.[1];
  return typeof value === 'number' && value > 0 ? value : undefined;
}

export async function listModels(endpoint: string): Promise<ProviderModel[]> {
  const tags = TagsSchema.parse(await request(`${localBase(endpoint)}/api/tags`, undefined, 5_000));
  return Promise.all(tags.models.map(async (m) => {
    const contextLength = await showContextLength(endpoint, m.name).catch((err: unknown) => {
      log('warn', `could not read the context length for ${m.name}`, err);
      return undefined;
    });
    return { name: m.name, sizeBytes: m.size, ...(contextLength ? { contextLength } : {}) };
  }));
}

export interface ChatJsonRequest {
  readonly endpoint: string;
  readonly model: string;
  readonly system: string;
  readonly user: string;
  readonly schema: Readonly<Record<string, unknown>>;
  readonly numCtx: number;
  readonly signal?: AbortSignal | undefined;
}

/**
 * A cloud model is consented to by its name (see isCloudModel). A copy under another name would pass as
 * local, so Ollama is asked first; if it can't answer, nothing is sent.
 */
async function assertRunsHere(endpoint: string, model: string): Promise<void> {
  if (isCloudModel(model)) return;
  const show = ShowSchema.safeParse(await request(`${localBase(endpoint)}/api/show`, { model }, 10_000));
  if (!show.success) throw new TracelyError('OLLAMA_UNREACHABLE', 'Ollama did not say where this model runs, so nothing was sent.');
  if (show.data.remote_host || show.data.remote_model) {
    throw new TracelyError('REMOTE_NOT_ALLOWED', `The Ollama model "${model}" runs on another server although its name doesn't say so. Use it under its cloud name (ending -cloud or :cloud) so Tracely can ask you first, or pick a local model.`);
  }
}

export async function chatJson(req: ChatJsonRequest): Promise<unknown> {
  await assertRunsHere(req.endpoint, req.model);
  const body = {
    model: req.model,
    stream: false,
    format: req.schema,
    options: { temperature: 0.1, num_ctx: req.numCtx },
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.user },
    ],
  };
  const reply = ChatSchema.safeParse(await request(`${localBase(req.endpoint)}/api/chat`, body, 300_000, req.signal));
  if (!reply.success) throw new TracelyError('MODEL_OUTPUT_INVALID');
  try {
    return JSON.parse(reply.data.message.content) as unknown;
  } catch {
    throw new TracelyError('MODEL_OUTPUT_INVALID');
  }
}

const endpointOf = (ref: ProviderRef): string => ref.baseUrl ?? DEFAULT_BASE_URLS.ollama ?? 'http://127.0.0.1:11434';

export const ollamaAdapter: ProviderAdapter = {
  listModels: (ref) => listModels(endpointOf(ref)),
  contextLength: (ref, model) => showContextLength(endpointOf(ref), model),
  chatJson: (ref, req) => chatJson({ endpoint: endpointOf(ref), ...req }),
  checkModel: async (ref, model) => { await showContextLength(endpointOf(ref), model); },
};
