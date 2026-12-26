import type { ProviderKind } from './providers';

/**
 * How much a model may be sent. The companion and the panel both use these, so the estimate the user
 * sees before a run is the budget the run actually uses.
 */

// Ollama allocates num_ctx up front in RAM or VRAM; larger windows can stall a laptop.
export const LOCAL_CONTEXT_CAP = 32_768;
const DEFAULT_CONTEXT_LOCAL = 8192;
const DEFAULT_CONTEXT_REMOTE = 32_768;
/** Share of the context window given to code; the rest is instructions, hints, and room for the answer. */
export const CODE_SHARE = 0.6;
export const DEFAULT_MAX_REQUEST_TOKENS = 100_000;
export const DEFAULT_MAX_SCAN_TOKENS = 500_000;
/** Rough tokens per rendered source line ("123| code"), for estimates before files are read. */
export const TOKENS_PER_LINE = 10;

// Input limits for providers whose model APIs don't report them. Anthropic, Gemini, and Ollama report their own.
// ponytail: hand-kept table; unknown models fall back to 32k, which is safe but small.
const KNOWN_CONTEXT: ReadonlyArray<readonly [ProviderKind, RegExp, number]> = [
  ['openai', /^gpt-5/, 272_000],
  ['openai', /^gpt-4\.1/, 1_047_576],
  ['openai', /^(gpt-4o|chatgpt-4o|gpt-4-turbo)/, 128_000],
  ['openai', /^o\d/, 200_000],
  ['xai', /^grok-(4|code)/, 256_000],
  ['xai', /^grok-[23]/, 131_072],
];

export function knownContext(kind: ProviderKind, model: string): number | undefined {
  return KNOWN_CONTEXT.find(([k, re]) => k === kind && re.test(model))?.[2];
}

/** The context window Tracely fills for one request: the model's own limit, capped by the user's per-request limit. */
export function contextWindow(opts: {
  readonly kind: ProviderKind;
  readonly model: string;
  readonly local: boolean;
  readonly reported?: number | undefined;
  readonly maxRequestTokens?: number | undefined;
}): number {
  const own = opts.reported ?? knownContext(opts.kind, opts.model) ?? (opts.local ? DEFAULT_CONTEXT_LOCAL : DEFAULT_CONTEXT_REMOTE);
  return Math.min(own, opts.local ? LOCAL_CONTEXT_CAP : Infinity, opts.maxRequestTokens ?? DEFAULT_MAX_REQUEST_TOKENS);
}

export const codeBudget = (window: number): number => Math.floor(window * CODE_SHARE);

/**
 * Most code one scan request carries, however large the context. In real-repo scans, a request packed
 * with dozens of functions came back with a few findings and missed the rest; smaller batches get each
 * function a closer read for about the same total tokens. 4k was tried and measured no better than 12k
 * on the diff benchmark (repeated runs), at a third more tokens for the repeated instructions.
 */
export const SCAN_BATCH_CODE_TOKENS = 12_000;

/** Instructions and map hints sent with every scan request, on top of its code. Used to estimate a scan's cost. */
export const SCAN_REQUEST_OVERHEAD_TOKENS = 1_500;

/** Findings one scan request may return; an investigation asks for its 5 likeliest causes. */
export const SCAN_MAX_FINDINGS = 10;
export const INVESTIGATE_MAX_FINDINGS = 5;
