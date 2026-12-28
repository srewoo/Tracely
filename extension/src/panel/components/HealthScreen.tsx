import { useEffect } from 'preact/hooks';
import { health } from '../state';
import { Mark } from './icons';

const POLL_MS = 3000;

/** Shown until the analysis engine, a background page of this extension, answers. */
export function HealthScreen({ onRetry }: { readonly onRetry: () => void }) {
  const h = health.value;
  const failed = h.state === 'error';
  useEffect(() => {
    if (!failed) return undefined;
    const timer = setInterval(onRetry, POLL_MS);
    return () => clearInterval(timer);
  }, [failed, onRetry]);

  if (h.state === 'ok') return null;
  if (h.state === 'checking') return <div class="centered"><Mark size={28} /><p class="muted" role="status">Starting Tracely…</p></div>;
  return (
    <div class="centered">
      <Mark size={28} />
      <h1 class="h1">Tracely couldn't start</h1>
      <p class="muted">{h.message}</p>
      <p class="small muted" role="status">Trying again every few seconds. If this stays, turn the extension off and on in chrome://extensions.</p>
      <button class="btn" onClick={onRetry}>Retry now</button>
    </div>
  );
}
