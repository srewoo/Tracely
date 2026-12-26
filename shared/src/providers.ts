import { z } from 'zod';

export const ProviderKindSchema = z.enum(['ollama', 'anthropic', 'openai', 'gemini', 'xai', 'compatible']);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

export const ProviderRefSchema = z.object({
  kind: ProviderKindSchema,
  baseUrl: z.string().url().optional(),
});
export type ProviderRef = z.infer<typeof ProviderRefSchema>;

export const PROVIDER_LABELS: Readonly<Record<ProviderKind, string>> = {
  ollama: 'Ollama',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  xai: 'xAI Grok',
  compatible: 'OpenAI-compatible',
};

export const DEFAULT_BASE_URLS: Readonly<Record<ProviderKind, string | null>> = {
  ollama: 'http://127.0.0.1:11434',
  anthropic: null,
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  xai: 'https://api.x.ai/v1',
  compatible: null,
};

/** Providers whose base URL the user may set. The rest always use their official endpoint. */
export const CONFIGURABLE_BASE_URL: ReadonlySet<ProviderKind> = new Set(['ollama', 'compatible']);

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopbackUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Ollama's cloud models ("gpt-oss:120b-cloud", "glm-4.6:cloud") run on Ollama's servers, not here. */
export const isCloudModel = (model: string): boolean => /[-:]cloud$/i.test(model.trim());

/**
 * Local means inference runs on this machine, so code never leaves it. It depends on the model too:
 * pass the model, or undefined only when asking about the endpoint itself (listing its models).
 */
export function isLocalProvider(ref: ProviderRef, model: string | undefined): boolean {
  if (model !== undefined && isCloudModel(model)) return false;
  if (ref.kind === 'ollama') return true;
  if (ref.kind === 'compatible') return isLoopbackUrl(ref.baseUrl);
  return false;
}
