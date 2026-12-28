import { config } from '../platform/config';
import { requestSignal, sleep } from '../cancel';
import { CONFIGURABLE_BASE_URL, DEFAULT_BASE_URLS, TracelyError, isLoopbackUrl, type ProviderRef } from '@tracely/shared';

/** A non-2xx reply the adapter may want to handle itself (e.g. retry a 400 without a schema). */
export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly text: string) {
    super(`HTTP ${status}`);
    this.name = 'HttpStatusError';
  }
}

export interface HttpOptions {
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly timeoutMs: number;
  /** Retry timeouts, dropped connections, 429 and 5xx with backoff. For model calls, not quick UI lookups. */
  readonly retry?: boolean;
  readonly signal?: AbortSignal | undefined;
}

// Waits before retry 1 and 2. A timeout is retried once only: each attempt can already take minutes.
export const retryPolicy = { delaysMs: [2_000, 8_000] as readonly number[], maxRetryAfterMs: 30_000 };
const TRANSIENT_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);

class Transient extends Error {
  constructor(readonly final: Error, readonly timedOut: boolean, readonly retryAfterMs?: number) {
    super(final.message);
  }
}

function retryAfter(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const secs = Number(raw);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(raw) - Date.now();
  return ms > 0 ? Math.min(ms, retryPolicy.maxRetryAfterMs) : undefined;
}

/**
 * The base URL for a provider. Only Ollama and OpenAI-compatible endpoints are user-configurable;
 * tests can point any provider at a stub with config.allowBaseOverride.
 */
export function baseUrlFor(ref: ProviderRef): string {
  const override = config.allowBaseOverride ? ref.baseUrl : undefined;
  const configured = CONFIGURABLE_BASE_URL.has(ref.kind) ? ref.baseUrl : undefined;
  const url = override ?? configured ?? DEFAULT_BASE_URLS[ref.kind];
  if (!url) throw new TracelyError('BAD_REQUEST', 'Set the base URL for this provider in Settings.');
  if (ref.kind === 'compatible' && !override && !isLoopbackUrl(url) && !url.startsWith('https://')) {
    throw new TracelyError('BAD_REQUEST', 'Remote OpenAI-compatible endpoints must use https://.');
  }
  const trimmed = url.replace(/\/+$/, '');
  // People paste the full endpoint (…/v1/chat/completions); paths are appended to the base, so drop it.
  return ref.kind === 'compatible' ? trimmed.replace(/\/(?:chat\/completions|completions|models)$/i, '') : trimmed;
}

/** The provider's own error text, e.g. {"error":{"message":"…"}}, short enough to show. */
function providerMessage(text: string): string {
  let message = text;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const inner = typeof parsed.error === 'object' ? parsed.error?.message : parsed.error ?? parsed.message;
    if (typeof inner === 'string') message = inner;
  } catch { /* plain-text body */ }
  return message.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** A 400/422 the adapter could not handle itself, as an error the user can act on. */
export function providerError(err: HttpStatusError): TracelyError {
  const detail = providerMessage(err.text);
  return new TracelyError('PROVIDER_REJECTED', `The provider rejected the request (HTTP ${err.status})${detail ? `: ${detail}` : '.'}`);
}

function statusError(status: number, text: string): TracelyError | HttpStatusError {
  if (status === 401 || status === 403) return new TracelyError('PROVIDER_AUTH');
  if (status === 429) return new TracelyError('RATE_LIMITED');
  if (status === 404 && /model/i.test(text)) return new TracelyError('MODEL_MISSING');
  if (/context length|context window|too many tokens|maximum context/i.test(text)) return new TracelyError('CONTEXT_LIMIT');
  if (status === 400 || status === 422) return new HttpStatusError(status, text);
  return new TracelyError('PROVIDER_UNREACHABLE', `The provider returned HTTP ${status}.`);
}

async function attempt(url: string, opts: HttpOptions): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: { ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }), ...opts.headers },
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
      signal: requestSignal(opts.timeoutMs, opts.signal),
      // These requests carry keys and code, which must not follow a redirect to another address.
      redirect: 'error',
      // The key decides who is asking, never a login the browser happens to have on that site.
      credentials: 'omit',
    });
  } catch (err) {
    if (opts.signal?.aborted) throw new TracelyError('CANCELLED');
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new Transient(new TracelyError('PROVIDER_UNREACHABLE', timedOut ? 'The provider took too long to respond.' : undefined), timedOut);
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    if (opts.signal?.aborted) throw new TracelyError('CANCELLED');
    throw new Transient(new TracelyError('PROVIDER_UNREACHABLE', 'The connection to the provider was interrupted.'), false);
  }
  if (!res.ok) {
    const err = statusError(res.status, text);
    if (TRANSIENT_STATUS.has(res.status) && !(err instanceof TracelyError && err.code === 'CONTEXT_LIMIT')) throw new Transient(err, false, retryAfter(res));
    throw err;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new TracelyError('PROVIDER_UNREACHABLE', 'The provider returned a response Tracely could not read.');
  }
}

export async function requestJson(url: string, opts: HttpOptions): Promise<unknown> {
  for (let n = 0; ; n++) {
    try {
      return await attempt(url, opts);
    } catch (err) {
      if (!(err instanceof Transient)) throw err;
      const wait = retryPolicy.delaysMs[n];
      if (!opts.retry || wait === undefined || (err.timedOut && n >= 1)) throw err.final;
      await sleep(err.retryAfterMs ?? wait, opts.signal);
    }
  }
}
