import { TracelyError, type ProviderModel, type ProviderRef } from '@tracely/shared';

export interface ChatRequest {
  readonly model: string;
  readonly system: string;
  readonly user: string;
  readonly schema: Readonly<Record<string, unknown>>;
  readonly numCtx: number;
  /** Close reading, such as a scan: let a reasoning model think longer, where the provider has a setting for it. */
  readonly thorough?: boolean | undefined;
  /** Stops the request when the run it belongs to is cancelled. */
  readonly signal?: AbortSignal | undefined;
}

export interface ProviderAdapter {
  listModels(ref: ProviderRef, apiKey?: string): Promise<ProviderModel[]>;
  contextLength(ref: ProviderRef, model: string, apiKey?: string): Promise<number | undefined>;
  chatJson(ref: ProviderRef, req: ChatRequest, apiKey?: string): Promise<unknown>;
  /** Throws MODEL_MISSING (or an auth/network error) unless the model can be used with this key. */
  checkModel(ref: ProviderRef, model: string, apiKey?: string): Promise<void>;
}

/** Parses a model's JSON answer, tolerating a ```json fence around it. */
export function parseModelJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(trimmed);
  try {
    return JSON.parse(fenced?.[1] ?? trimmed) as unknown;
  } catch {
    throw new TracelyError('MODEL_OUTPUT_INVALID');
  }
}

/** Instruction appended when a provider can't enforce the schema itself. */
export function schemaInstruction(schema: Readonly<Record<string, unknown>>): string {
  return `\n\nRespond with a single JSON object only, no prose, matching this JSON schema:\n${JSON.stringify(schema)}`;
}

export function requireKey(apiKey: string | undefined, provider: string): string {
  if (!apiKey) throw new TracelyError('PROVIDER_AUTH', `Add a ${provider} API key in Settings.`);
  return apiKey;
}
