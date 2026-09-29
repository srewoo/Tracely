import { z } from 'zod';
import { COMPANION_REQUEST_TYPES, EnvelopeSchema, ErrorPayloadSchema } from '@tracely/shared';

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

export const VaultStatusSchema = z.object({ credentials: z.array(CredentialMetaSchema) });
export type VaultStatus = z.infer<typeof VaultStatusSchema>;

export const HealthOkSchema = z.object({ version: z.string() });

const kind = <K extends string>(k: K) => z.literal(k);

export const PanelMessageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: kind('health') }),
  z.object({ kind: kind('vault.status') }),
  z.object({ kind: kind('vault.clear') }),
  z.object({
    kind: kind('vault.put'),
    credentialKind: CredentialKindSchema.default('git'),
    label: z.string().trim().min(1).max(100),
    host: z.string().trim().min(1).max(255),
    secret: z.string().min(1).max(4096),
  }),
  z.object({ kind: kind('vault.remove'), id: z.string().min(1) }),
  z.object({
    kind: kind('companion'),
    type: z.enum(COMPANION_REQUEST_TYPES),
    payload: z.record(z.unknown()),
    tokenId: z.string().optional(),
    apiKeyId: z.string().optional(),
  }),
]);
export type PanelMessage = z.infer<typeof PanelMessageSchema>;

export const PanelResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: ErrorPayloadSchema }),
]);
export type PanelResult = z.infer<typeof PanelResultSchema>;

export const PanelEventSchema = z.object({ kind: z.literal('event'), env: EnvelopeSchema });
