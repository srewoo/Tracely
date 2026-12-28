import { z } from 'zod';
import { ENGINE_REQUEST_TYPES, EnvelopeSchema, ErrorPayloadSchema } from '@tracely/shared';

export const CredentialKindSchema = z.enum(['git', 'provider', 'tracker']);
export type CredentialKind = z.infer<typeof CredentialKindSchema>;

export const CredentialMetaSchema = z.object({
  id: z.string(),
  kind: CredentialKindSchema,
  label: z.string(),
  host: z.string(),
  last4: z.string(),
  createdAt: z.string(),
});
export type CredentialMeta = z.infer<typeof CredentialMetaSchema>;

export const VaultStatusSchema = z.object({
  credentials: z.array(CredentialMetaSchema),
  /** A passphrase protects the saved secrets. */
  protected: z.boolean().default(false),
  /** Protected, and not unlocked in this browser session. Credential labels stay visible; secrets don't. */
  locked: z.boolean().default(false),
});
export type VaultStatus = z.infer<typeof VaultStatusSchema>;

const kind = <K extends string>(k: K) => z.literal(k);

export const PanelMessageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: kind('health') }),
  z.object({ kind: kind('vault.status') }),
  z.object({ kind: kind('vault.clear') }),
  z.object({ kind: kind('vault.unlock'), passphrase: z.string().min(1).max(1024) }),
  z.object({ kind: kind('vault.lock') }),
  /** Sets or changes the passphrase. The vault must be unlocked. */
  z.object({ kind: kind('vault.setPassphrase'), passphrase: z.string().min(12).max(1024) }),
  z.object({ kind: kind('vault.removePassphrase') }),
  z.object({
    kind: kind('vault.put'),
    credentialKind: CredentialKindSchema.default('git'),
    label: z.string().trim().min(1).max(100),
    host: z.string().trim().min(1).max(255),
    secret: z.string().min(1).max(4096),
  }),
  z.object({ kind: kind('vault.remove'), id: z.string().min(1) }),
  /** The answer only says the engine took the request; its reply follows as an event with the same id. */
  z.object({
    kind: kind('engine'),
    id: z.string().uuid(),
    type: z.enum(ENGINE_REQUEST_TYPES),
    payload: z.record(z.string(), z.unknown()),
    tokenId: z.string().optional(),
    apiKeyId: z.string().optional(),
    /** The second-review model's key, decrypted into payload.reviewModel.apiKey. */
    reviewApiKeyId: z.string().optional(),
  }),
]);
export type PanelMessage = z.infer<typeof PanelMessageSchema>;

export const PanelResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: ErrorPayloadSchema }),
]);
export type PanelResult = z.infer<typeof PanelResultSchema>;

export const PanelEventSchema = z.object({ kind: z.literal('event'), env: EnvelopeSchema });
