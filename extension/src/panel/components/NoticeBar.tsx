import { RECOVERY } from '@tracely/shared';
import { notice } from '../state';

export function NoticeBar() {
  const current = notice.value;
  if (!current) return null;
  return (
    <div class="notice-bar" role="alert">
      <div style={{ flex: 1 }}>
        <strong>{current.message}</strong>
        <div class="small muted">{RECOVERY[current.code].action}</div>
      </div>
      <button class="btn btn-ghost btn-sm" onClick={() => { notice.value = null; }}>Dismiss</button>
    </div>
  );
}
