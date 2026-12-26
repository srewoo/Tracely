import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { TOKEN_PATTERNS } from './investigate/secrets';
import { paths } from './paths';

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

export function log(level: 'info' | 'warn' | 'error', message: string, detail?: unknown): void {
  try {
    mkdirSync(paths.logs(), { recursive: true, mode: 0o700 });
    const line = JSON.stringify({
      t: new Date().toISOString(),
      level,
      message: redact(message),
      detail: detail === undefined ? undefined : redact(describe(detail)),
    });
    appendFileSync(join(paths.logs(), 'companion.log'), `${line}\n`, { mode: 0o600 });
  } catch {
    // Logging must never take down the host; stdout is reserved for protocol frames.
  }
}
