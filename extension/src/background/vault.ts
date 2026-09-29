import { z } from 'zod';
import { TracelyError } from '@tracely/shared';
import { CredentialKindSchema, type CredentialKind, type CredentialMeta, type VaultStatus } from '../lib/panel-messages';
import { generateDataKey, openSealed, seal } from './crypto';
import type { KeyStore } from './keystore';
import type { KeyValueArea } from './storage';

const VAULT_KEY = 'vault';

const SealedSchema = z.object({ iv: z.string(), ct: z.string() });
const StoredCredentialSchema = z.object({
  id: z.string(), kind: CredentialKindSchema.default('git'), label: z.string(), host: z.string(), last4: z.string(),
  createdAt: z.string(), sealed: SealedSchema,
});
const VaultRecordSchema = z.object({ version: z.literal(2), credentials: z.array(StoredCredentialSchema) });
type VaultRecord = z.infer<typeof VaultRecordSchema>;
type StoredCredential = z.infer<typeof StoredCredentialSchema>;

export interface NewCredential {
  readonly kind?: CredentialKind;
  readonly label: string;
  readonly host: string;
  readonly secret: string;
}

const toMeta = (c: StoredCredential): CredentialMeta => ({ id: c.id, kind: c.kind, label: c.label, host: c.host, last4: c.last4, createdAt: c.createdAt });

/**
 * Credentials are sealed with AES-GCM under a non-extractable key kept by the browser.
 * There is no passphrase (the user's choice): anyone who can run code as this extension, or copy this
 * browser profile with its key store, can use the saved tokens. See PRD §7.14.
 */
export class Vault {
  private readonly now: () => number;

  constructor(private readonly local: KeyValueArea, private readonly keys: KeyStore, opts: { readonly now?: () => number } = {}) {
    this.now = opts.now ?? Date.now;
  }

  async status(): Promise<VaultStatus> {
    return { credentials: (await this.load()).credentials.map(toMeta) };
  }

  async put(input: NewCredential): Promise<CredentialMeta> {
    const rec = await this.load();
    const credential: StoredCredential = {
      id: crypto.randomUUID(), kind: input.kind ?? 'git', label: input.label, host: input.host, last4: input.secret.slice(-4),
      createdAt: new Date(this.now()).toISOString(), sealed: await seal(await this.key(), new TextEncoder().encode(input.secret)),
    };
    await this.save({ ...rec, credentials: [...rec.credentials, credential] });
    return toMeta(credential);
  }

  async remove(id: string): Promise<void> {
    const rec = await this.load();
    await this.save({ ...rec, credentials: rec.credentials.filter((c) => c.id !== id) });
  }

  async secret(id: string): Promise<string> {
    const credential = (await this.load()).credentials.find((c) => c.id === id);
    if (!credential) throw new TracelyError('BAD_REQUEST', 'That saved token no longer exists.');
    return new TextDecoder().decode(await openSealed(await this.key(), credential.sealed));
  }

  async clear(): Promise<void> {
    await this.local.remove(VAULT_KEY);
    await this.keys.clear();
  }

  private async key(): Promise<CryptoKey> {
    const existing = await this.keys.load();
    if (existing) return existing;
    const created = await generateDataKey();
    await this.keys.save(created);
    return created;
  }

  /** A slice 1 record (passphrase-wrapped, version 1) can't be decrypted any more, so it starts fresh. */
  private async load(): Promise<VaultRecord> {
    const parsed = VaultRecordSchema.safeParse(await this.local.get(VAULT_KEY));
    return parsed.success ? parsed.data : { version: 2, credentials: [] };
  }

  private async save(rec: VaultRecord): Promise<void> {
    await this.local.set(VAULT_KEY, rec);
  }
}
