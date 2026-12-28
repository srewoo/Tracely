import type { z } from 'zod';
import { ErrorPayloadSchema, RECOVERY, type EngineRequestType, type Envelope, type ErrorPayload } from '@tracely/shared';
import { EngineIdSchema } from '../lib/engine-messages';
import { PanelEventSchema, PanelResultSchema, type PanelMessage } from '../lib/panel-messages';
import { ensureAccess } from './access';
import { PanelError } from './panel-error';

export { PanelError } from './panel-error';

export async function call<S extends z.ZodTypeAny>(message: PanelMessage, schema: S): Promise<z.infer<S>> {
  const raw: unknown = await chrome.runtime.sendMessage(message);
  const result = PanelResultSchema.safeParse(raw);
  if (!result.success) throw new PanelError('ENGINE_STOPPED', "Tracely's background worker didn't respond.");
  if (!result.data.ok) throw new PanelError(result.data.error.code, result.data.error.message);
  return schema.parse(result.data.data);
}

export interface Credentials {
  readonly tokenId?: string | undefined;
  readonly apiKeyId?: string | undefined;
  readonly reviewApiKeyId?: string | undefined;
}

interface Waiting {
  /** The engine that took the request; unknown until it says so. */
  engineId?: string;
  readonly resolve: (payload: unknown) => void;
  readonly reject: (err: PanelError) => void;
}

const waiting = new Map<string, Waiting>();
let listening = false;

function settle(env: Envelope): void {
  const request = waiting.get(env.id);
  if (!request) return;
  if (env.type !== 'error' && !env.type.endsWith('.ok')) return; // progress of a run, not a reply
  waiting.delete(env.id);
  if (env.type !== 'error') return request.resolve(env.payload);
  const error = ErrorPayloadSchema.safeParse(env.payload);
  request.reject(error.success ? new PanelError(error.data.code, error.data.message) : new PanelError('INTERNAL', RECOVERY.INTERNAL.message));
}

/** Asks the engine for something. It may take minutes, so the reply comes as an event, not as this call's answer. */
export async function engine<S extends z.ZodTypeAny>(
  type: EngineRequestType,
  payload: Record<string, unknown>,
  schema: S,
  credentials: Credentials = {},
): Promise<z.infer<S>> {
  await ensureAccess(type, payload);
  if (!listening) {
    onEvent(settle);
    listening = true;
  }
  const id = crypto.randomUUID();
  const reply = new Promise<unknown>((resolve, reject) => { waiting.set(id, { resolve, reject }); });
  const { tokenId, apiKeyId, reviewApiKeyId } = credentials;
  try {
    const { engineId } = await call({ kind: 'engine', id, type, payload, ...(tokenId ? { tokenId } : {}), ...(apiKeyId ? { apiKeyId } : {}), ...(reviewApiKeyId ? { reviewApiKeyId } : {}) }, EngineIdSchema);
    const request = waiting.get(id);
    if (request) request.engineId = engineId;
  } catch (err) {
    waiting.delete(id);
    throw err;
  }
  return schema.parse(await reply);
}

export const isWaiting = (): boolean => waiting.size > 0;

/** Fails every request that a stopped engine had taken. `current` is the engine running now, if any. */
export function dropStopped(current: string | null): void {
  for (const [id, request] of waiting) {
    if (request.engineId === undefined || request.engineId === current) continue;
    waiting.delete(id);
    request.reject(new PanelError('ENGINE_STOPPED', RECOVERY.ENGINE_STOPPED.message));
  }
}

export function onEvent(listener: (env: Envelope) => void): () => void {
  const handler = (message: unknown): void => {
    const parsed = PanelEventSchema.safeParse(message);
    if (parsed.success) listener(parsed.data.env);
  };
  chrome.runtime.onMessage.addListener(handler);
  return () => chrome.runtime.onMessage.removeListener(handler);
}

export function toErrorPayload(err: unknown): ErrorPayload {
  if (err instanceof PanelError) return { code: err.code, message: err.message };
  return { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) };
}
