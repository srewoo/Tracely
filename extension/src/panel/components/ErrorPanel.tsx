import { RECOVERY, type ErrorPayload } from '@tracely/shared';

export function ErrorPanel({ error, onRetry }: { readonly error: ErrorPayload; readonly onRetry?: () => void }) {
  return (
    <div class="error-panel" role="alert">
      <p class="error-title">{error.message}</p>
      <p class="small muted">{RECOVERY[error.code].action}</p>
      {onRetry && <button class="btn btn-sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}
