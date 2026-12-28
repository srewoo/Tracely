import { toErrorPayload } from '../api';
import { accessNeeded, notice } from '../state';
import { refreshVault } from './vault';

export function reportError(err: unknown): void {
  const error = toErrorPayload(err);
  // The access bar already asks for this, with a button that fixes it.
  if ((error.code === 'HOST_ACCESS' || error.code === 'FOLDER_ACCESS') && accessNeeded.value) return;
  notice.value = error;
  // The unlock bar follows the vault's status, so a locked-vault failure anywhere brings it up.
  if (error.code === 'VAULT_LOCKED') void refreshVault().catch(() => undefined);
}
