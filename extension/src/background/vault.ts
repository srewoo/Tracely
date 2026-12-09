import { z } from 'zod';
import { TracelyError } from '@tracely/shared';
import { CredentialKindSchema, type CredentialKind, type CredentialMeta, type VaultStatus } from '../lib/panel-messages';
import { fromBase64, toBase64 } from '../lib/base64';
import { PBKDF2_ITERATIONS, deriveWrappingKey, generateDataKey, importDataKey, openSealed, randomBytes, seal } from './crypto';
import type { KeyStore } from './keystore';
import type { KeyValueArea } from './storage';

const VAULT_KEY = 'vault';
/** chrome.storage.session: the unwrapped data key while unlocked. Memory only, gone when the browser quits. */
const SESSION_KEY = 'vaultKey';

const SealedSchema = z.object({ iv: z.string(), ct: z.string() });
const StoredCredentialSchema = z.object({
  id: z.string(), kind: CredentialKindSchema.default('git'), label: z.string(), host: z.string(), last4: z.string(),
  createdAt: z.string(), sealed: SealedSchema,
});
const LockSchema = z.object({ salt: z.string(), iterations: z.number().int().positive(), wrapped: SealedSchema });
/**
 * `lock` is present only when a passphrase protects the vault: the data key, sealed under the passphrase
 * key. It lives in the same record as the credentials so resealing them and setting it is one write.
 */
const VaultRecordSchema = z.object({ version: z.literal(2), credentials: z.array(StoredCredentialSchema), lock: LockSchema.optional() });
type VaultRecord = z.infer<typeof VaultRecordSchema>;
type StoredCredential = z.infer<typeof StoredCredentialSchema>;
type Lock = z.infer<typeof LockSchema>;

export interface NewCredential {
  readonly kind?: CredentialKind;
  readonly label: string;
  readonly host: string;
  readonly secret: string;
}

const toMeta = (c: StoredCredential): CredentialMeta => ({ id: c.id, kind: c.kind, label: c.label, host: c.host, last4: c.last4, createdAt: c.createdAt });
const DATA_KEY_BYTES = 32;
const SALT_BYTES = 16;

/**
 * Credentials are sealed with AES-GCM.
 *
 * Without a passphrase (the default), the data key is a non-extractable key kept by the browser: anyone
 * who can run code as this extension, or copy this browser profile with its key store, can use the
 * saved tokens.
 *
 * With a passphrase, the data key exists at rest only wrapped by a PBKDF2-derived key. Unlocking puts it
 * in chrome.storage.session, which lives in memory, is cleared when the browser quits, and is not
 * readable by content scripts. A copied profile then holds nothing usable without the passphrase.
 */
export class Vault {
  private readonly now: () => number;

  constructor(
    private readonly local: KeyValueArea,
    private readonly keys: KeyStore,
    private readonly session: KeyValueArea,
    opts: { readonly now?: () => number } = {},
  ) {
    this.now = opts.now ?? Date.now;
  }

  async status(): Promise<VaultStatus> {
    const lock = await this.lock_();
    const locked = lock !== null && (await this.sessionKey()) === null;
    return { credentials: (await this.load()).credentials.map(toMeta), protected: lock !== null, locked };
  }

  async put(input: NewCredential): Promise<CredentialMeta> {
    const key = await this.key();
    const rec = await this.load();
    const credential: StoredCredential = {
      id: crypto.randomUUID(), kind: input.kind ?? 'git', label: input.label, host: input.host, last4: input.secret.slice(-4),
      createdAt: new Date(this.now()).toISOString(), sealed: await seal(key, new TextEncoder().encode(input.secret)),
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
    await this.session.remove(SESSION_KEY);
    await this.keys.clear();
  }

  /** Unlocks a protected vault for this browser session. A wrong passphrase changes nothing. */
  async unlock(passphrase: string): Promise<void> {
    const lock = await this.lock_();
    if (!lock) return;
    const wrapping = await deriveWrappingKey(passphrase, fromBase64(lock.salt), lock.iterations);
    let raw: Uint8Array;
    try {
      raw = await openSealed(wrapping, lock.wrapped);
    } catch {
      throw new TracelyError('BAD_REQUEST', 'That passphrase is not correct.');
    }
    await this.session.set(SESSION_KEY, toBase64(raw));
  }

  /** Forgets the unlocked key; saved secrets stay sealed until the next unlock. */
  async lock(): Promise<void> {
    await this.session.remove(SESSION_KEY);
  }

  /**
   * Protects the vault with a passphrase, or changes it. Every secret is resealed under a new data key,
   * so the old browser-held key (or the old passphrase) can no longer open anything.
   */
  async setPassphrase(passphrase: string): Promise<void> {
    const plain = await this.openAll();
    const raw = randomBytes(DATA_KEY_BYTES);
    const salt = randomBytes(SALT_BYTES);
    const wrapping = await deriveWrappingKey(passphrase, salt, PBKDF2_ITERATIONS);
    const lock: Lock = { salt: toBase64(salt), iterations: PBKDF2_ITERATIONS, wrapped: await seal(wrapping, raw) };
    const credentials = await this.reseal(plain, await importDataKey(raw));
    await this.save({ version: 2, credentials, lock });
    await this.session.set(SESSION_KEY, toBase64(raw));
    await this.keys.clear();
  }

  /** Back to the default: a browser-held key, no passphrase. The vault must be unlocked. */
  async removePassphrase(): Promise<void> {
    if (!(await this.lock_())) return;
    const plain = await this.openAll();
    const key = await generateDataKey();
    await this.keys.save(key);
    const credentials = await this.reseal(plain, key);
    await this.save({ version: 2, credentials });
    await this.session.remove(SESSION_KEY);
  }

  private async openAll(): Promise<Array<{ readonly credential: StoredCredential; readonly secret: Uint8Array }>> {
    const key = await this.key();
    const out: Array<{ credential: StoredCredential; secret: Uint8Array }> = [];
    for (const credential of (await this.load()).credentials) out.push({ credential, secret: await openSealed(key, credential.sealed) });
    return out;
  }

  private async reseal(plain: ReadonlyArray<{ readonly credential: StoredCredential; readonly secret: Uint8Array }>, key: CryptoKey): Promise<StoredCredential[]> {
    const out: StoredCredential[] = [];
    for (const { credential, secret } of plain) out.push({ ...credential, sealed: await seal(key, secret) });
    return out;
  }

  private async lock_(): Promise<Lock | null> {
    return (await this.load()).lock ?? null;
  }

  private async sessionKey(): Promise<CryptoKey | null> {
    const raw = await this.session.get(SESSION_KEY);
    return typeof raw === 'string' && raw ? importDataKey(fromBase64(raw)) : null;
  }

  private async key(): Promise<CryptoKey> {
    if (await this.lock_()) {
      const unlocked = await this.sessionKey();
      if (!unlocked) throw new TracelyError('VAULT_LOCKED');
      return unlocked;
    }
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
