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
