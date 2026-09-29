import { toErrorPayload } from '../api';
import { notice } from '../state';

export function reportError(err: unknown): void {
  notice.value = toErrorPayload(err);
}
