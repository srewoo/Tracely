import type { ProviderKind } from '@tracely/shared';
import { anthropicAdapter } from './anthropic';
import { geminiAdapter } from './gemini';
import { ollamaAdapter } from './ollama';
import { openaiAdapter } from './openai';
import type { ProviderAdapter } from './types';

const ADAPTERS: Readonly<Record<ProviderKind, ProviderAdapter>> = {
  ollama: ollamaAdapter,
  anthropic: anthropicAdapter,
  openai: openaiAdapter,
  xai: openaiAdapter,
  compatible: openaiAdapter,
  gemini: geminiAdapter,
};

export const adapterFor = (kind: ProviderKind): ProviderAdapter => ADAPTERS[kind];
