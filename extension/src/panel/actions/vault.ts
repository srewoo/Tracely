import { z } from 'zod';
import { CredentialMetaSchema, VaultStatusSchema, type CredentialKind } from '../../lib/panel-messages';
import { call } from '../api';
import { vault } from '../state';

const Done = z.object({});

export async function refreshVault(): Promise<void> {
  vault.value = await call({ kind: 'vault.status' }, VaultStatusSchema);
}

export interface NewCredential {
  readonly label: string;
  readonly host: string;
  readonly secret: string;
  readonly credentialKind?: CredentialKind;
}

export async function addToken(input: NewCredential): Promise<string> {
  const meta = await call({ kind: 'vault.put', credentialKind: input.credentialKind ?? 'git', label: input.label, host: input.host, secret: input.secret }, CredentialMetaSchema);
  await refreshVault();
  return meta.id;
}

export async function removeToken(id: string): Promise<void> {
  await call({ kind: 'vault.remove', id }, Done);
  await refreshVault();
}

export async function unlockVault(passphrase: string): Promise<void> {
  vault.value = await call({ kind: 'vault.unlock', passphrase }, VaultStatusSchema);
}

export async function lockVault(): Promise<void> {
  vault.value = await call({ kind: 'vault.lock' }, VaultStatusSchema);
}

/** Sets or changes the passphrase; every saved secret is resealed. */
export async function setPassphrase(passphrase: string): Promise<void> {
  vault.value = await call({ kind: 'vault.setPassphrase', passphrase }, VaultStatusSchema);
}

export async function removePassphrase(): Promise<void> {
  vault.value = await call({ kind: 'vault.removePassphrase' }, VaultStatusSchema);
}
