import { toErrorPayload } from '../api';
import { notice } from '../state';
import { refreshVault } from './vault';

export function reportError(err: unknown): void {
  notice.value = toErrorPayload(err);
  // The unlock bar follows the vault's status, so a locked-vault failure anywhere brings it up.
  if (notice.value.code === 'VAULT_LOCKED') void refreshVault().catch(() => undefined);
}
