import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';

const bytes = (data: string | Uint8Array): Uint8Array => (typeof data === 'string' ? utf8ToBytes(data) : data);

export const sha256Hex = (data: string | Uint8Array): string => bytesToHex(sha256(bytes(data)));
/** For Git object ids and cache keys, never for security. */
export const sha1Hex = (data: string | Uint8Array): string => bytesToHex(sha1(bytes(data)));
export const randomHex = (length: number): string => bytesToHex(randomBytes(length));
export { bytesToHex, sha1 };
