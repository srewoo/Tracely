import { fromBase64, toBase64 } from '../lib/base64';

export interface Sealed {
  readonly iv: string;
  readonly ct: string;
}

/** A non-extractable AES-GCM key: scripts can use it but can never read its bytes. */
export function generateDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, plaintext: Uint8Array): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  return { iv: toBase64(iv), ct: toBase64(ct) };
}

export async function openSealed(key: CryptoKey, sealed: Sealed): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.ct));
  return new Uint8Array(plain);
}

/** PBKDF2-SHA-256 iterations for the passphrase (OWASP's 2023 guidance for this hash). */
export const PBKDF2_ITERATIONS = 600_000;

/** The key that wraps the vault's data key, derived from the user's passphrase. */
export async function deriveWrappingKey(passphrase: string, salt: Uint8Array, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** A data key from raw bytes; the CryptoKey itself can't be read back. */
export function importDataKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
