import { HealthOkSchema } from '../../lib/panel-messages';
import { call, toErrorPayload } from '../api';
import { health } from '../state';

export async function checkHealth(): Promise<boolean> {
  try {
    const { version } = await call({ kind: 'health' }, HealthOkSchema);
    health.value = { state: 'ok', version };
    return true;
  } catch (err) {
    const error = toErrorPayload(err);
    health.value = { state: 'error', code: error.code, message: error.message };
    return false;
  }
}
