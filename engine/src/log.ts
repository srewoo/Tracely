import { TOKEN_PATTERNS } from './investigate/secrets';

// Logs are stricter than model requests: any bearer value and any URL password goes.
const PATTERNS: readonly RegExp[] = [...TOKEN_PATTERNS, /Bearer\s+[A-Za-z0-9._~+/=-]+/gi, /\/\/[^/@\s:]+:[^/\s]+@/g];

export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join('[REDACTED]');
  for (const pattern of PATTERNS) out = out.replace(pattern, '[REDACTED]');
  return out;
}

function describe(detail: unknown): string {
  if (detail instanceof Error) return detail.stack ?? detail.message;
  return typeof detail === 'string' ? detail : JSON.stringify(detail);
}

type Level = 'info' | 'warn' | 'error';
let sink: (line: string, level: Level) => void = () => undefined;

/** Where log lines go: the worker's console in the extension, a file in tests and evals. */
export function setLogSink(next: (line: string, level: Level) => void): void {
  sink = next;
}

export function log(level: Level, message: string, detail?: unknown): void {
  try {
    sink(JSON.stringify({
      t: new Date().toISOString(),
      level,
      message: redact(message),
      detail: detail === undefined ? undefined : redact(describe(detail)),
    }), level);
  } catch {
    // Logging must never take down an analysis.
  }
}
