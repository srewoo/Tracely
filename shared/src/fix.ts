import { z } from 'zod';

/** A drafted fix. The panel shows it; the companion keeps its own copy for `fix.apply`. */
export const FixDraftSchema = z.object({
  /** Names this exact patch, so what was reviewed is what gets applied. */
  id: z.string(),
  diff: z.string(),
  explanation: z.string(),
  files: z.array(z.string()).min(1),
  model: z.string(),
  promptTokens: z.number().int().nonnegative(),
});
export type FixDraft = z.infer<typeof FixDraftSchema>;

/** A drafted fix written into the user's working copy (never committed). */
export const FixAppliedSchema = z.object({ path: z.string(), files: z.array(z.string()), at: z.string() });
export type FixApplied = z.infer<typeof FixAppliedSchema>;
