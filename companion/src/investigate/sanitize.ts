import type { RunContext, RunStart } from '@tracely/shared';
import { redactSecretLines, redactSecretText } from './secrets';
import type { FileWindow } from './windows';

export interface Sanitized {
  readonly symptom: string;
  readonly context: RunContext | undefined;
  readonly windows: FileWindow[];
  readonly redactions: number;
}

const CONTEXT_FIELDS = ['route', 'errorText', 'steps', 'runtime', 'source'] as const;

function cleanContext(context: RunContext, clean: (text: string) => string): RunContext {
  const out: { -readonly [K in keyof RunContext]: RunContext[K] } = {};
  for (const field of CONTEXT_FIELDS) {
    const value = context[field];
    if (value) out[field] = clean(value);
  }
  return out;
}

/** Everything that will be put in a prompt, with likely secrets removed. Line numbers are preserved. */
export function sanitizeForPrompt(input: RunStart, windows: readonly FileWindow[]): Sanitized {
  let redactions = 0;
  const clean = (text: string): string => {
    const r = redactSecretText(text);
    redactions += r.count;
    return r.text;
  };
  const context = input.context ? cleanContext(input.context, clean) : undefined;
  const safeWindows = windows.map((w) => {
    const r = redactSecretLines(w.lines);
    redactions += r.count;
    return { ...w, lines: r.lines };
  });
  return { symptom: clean(input.symptom), context, windows: safeWindows, redactions };
}
