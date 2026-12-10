import { posix, relative, isAbsolute } from 'node:path';
import { z } from 'zod';
import type { Advisory, CalledAt, Hit } from './advisory';
import { OsvVulnSchema, toAdvisory } from './advisory';

const FrameSchema = z.object({
  module: z.string().optional(),
  version: z.string().optional(),
  package: z.string().optional(),
  function: z.string().optional(),
  receiver: z.string().optional(),
  position: z.object({ filename: z.string().optional(), line: z.number().optional() }).optional(),
});
const MessageSchema = z.object({
  osv: OsvVulnSchema.optional(),
  finding: z.object({ osv: z.string(), fixed_version: z.string().optional(), trace: z.array(FrameSchema).default([]) }).optional(),
});
type Message = z.infer<typeof MessageSchema>;

/** govulncheck -json prints pretty-printed objects back to back (not one per line), so split on brace depth. */
export function splitJsonStream(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') { if (depth++ === 0) start = i; }
    else if (c === '}' && --depth === 0 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; }
  }
  return out;
}

function callerPosition(trace: readonly z.infer<typeof FrameSchema>[], moduleDir: string, repoRel: string): CalledAt | undefined {
  // Trace runs from the vulnerable symbol (first) out to your code (last).
  const symbol = trace[0];
  const last = [...trace].reverse().find((f) => f.position?.filename && f.position.line);
  if (!symbol?.function || !last?.position?.filename || !last.position.line) return undefined;
  const raw = last.position.filename;
  const inModule = isAbsolute(raw) ? relative(moduleDir, raw) : raw;
  const file = posix.normalize(posix.join(repoRel, inModule.split('\\').join('/')));
  const name = [symbol.package, symbol.receiver ? `${symbol.receiver}.${symbol.function}` : symbol.function].filter(Boolean).join('.');
  return { symbol: name, file, line: last.position.line };
}

/**
 * Turns govulncheck's stream into hits. Only findings whose trace starts at a function are kept: that is
 * govulncheck's own "your code calls it" test (package-only or module-only findings are not reported).
 * `moduleDir` is the absolute go.mod directory and `manifest` its go.mod path relative to the repository.
 */
export function parseGovulncheck(text: string, moduleDir: string, manifest: string): Hit[] {
  const messages: Message[] = [];
  for (const chunk of splitJsonStream(text)) {
    try { messages.push(MessageSchema.parse(JSON.parse(chunk))); } catch { /* an unknown message type; skip it */ }
  }
  const osvs = new Map(messages.flatMap((m) => (m.osv ? [[m.osv.id, m.osv] as const] : [])));
  const seen = new Map<string, Hit>();
  const repoRel = posix.dirname(manifest) === '.' ? '' : posix.dirname(manifest);
  for (const { finding } of messages) {
    const head = finding?.trace[0];
    if (!finding || !head?.function || !head.module) continue;
    const key = `${head.module}@${head.version ?? ''}\0${finding.osv}`;
    if (seen.has(key)) continue;
    const pkg = { name: head.module, version: (head.version ?? '').replace(/^v/, ''), ecosystem: 'Go', manifest };
    const osv = osvs.get(finding.osv) ?? { id: finding.osv };
    const base: Advisory = toAdvisory(osv, pkg);
    const advisory: Advisory = finding.fixed_version ? { ...base, fixed: finding.fixed_version.replace(/^v/, '') } : base;
    const called = callerPosition(finding.trace, moduleDir, repoRel);
    seen.set(key, { pkg, advisory, ...(called ? { called } : {}) });
  }
  return [...seen.values()];
}
