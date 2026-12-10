import type { z } from 'zod';
import type { CompanionRequestType, Envelope, ErrorCode, ErrorPayload } from '@tracely/shared';
import { PanelEventSchema, PanelResultSchema, type PanelMessage } from '../lib/panel-messages';

export class PanelError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'PanelError';
    this.code = code;
  }
}

export async function call<S extends z.ZodTypeAny>(message: PanelMessage, schema: S): Promise<z.infer<S>> {
  const raw: unknown = await chrome.runtime.sendMessage(message);
  const result = PanelResultSchema.safeParse(raw);
  if (!result.success) throw new PanelError('HOST_OFFLINE', 'The Tracely background worker did not respond.');
  if (!result.data.ok) throw new PanelError(result.data.error.code, result.data.error.message);
  return schema.parse(result.data.data);
}

export interface Credentials {
  readonly tokenId?: string | undefined;
  readonly apiKeyId?: string | undefined;
  readonly reviewApiKeyId?: string | undefined;
}

export function companion<S extends z.ZodTypeAny>(
  type: CompanionRequestType,
  payload: Record<string, unknown>,
  schema: S,
  credentials: Credentials = {},
): Promise<z.infer<S>> {
  const { tokenId, apiKeyId, reviewApiKeyId } = credentials;
  return call({ kind: 'companion', type, payload, ...(tokenId ? { tokenId } : {}), ...(apiKeyId ? { apiKeyId } : {}), ...(reviewApiKeyId ? { reviewApiKeyId } : {}) }, schema);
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
