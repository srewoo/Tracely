import { useEffect, useState } from 'preact/hooks';
import { health } from '../state';
import { CommandBlock } from './CommandBlock';
import { Mark } from './icons';

const INSTALL_COMMAND = 'npm run build && npm run install-host';
// Set for release builds (scripts/package-extension.sh); unpacked developer builds show only the source command.
const INSTALLER_URL: string | undefined = import.meta.env.VITE_TRACELY_INSTALLER_URL;
const POLL_MS = 3000;

/** The first hello can take a moment while Chrome starts the service; say so after a second. */
function Checking() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div class="centered">
      <Mark size={28} />
      <p class="muted" role="status">{slow ? 'Starting Tracely Service…' : 'Connecting to Tracely Service…'}</p>
    </div>
  );
}

export function HealthScreen({ onRetry }: { readonly onRetry: () => void }) {
  const h = health.value;
  const code = h.state === 'error' ? h.code : null;
  useEffect(() => {
    if (code === null || code === 'VERSION_MISMATCH') return undefined;
    const timer = setInterval(onRetry, POLL_MS);
    return () => clearInterval(timer);
  }, [code, onRetry]);

  if (h.state === 'ok') return null;
  if (h.state === 'checking') return <Checking />;
  const missing = h.code === 'HOST_NOT_INSTALLED';
  const title = missing ? 'Install Tracely Service' : h.code === 'VERSION_MISMATCH' ? 'Update Tracely' : 'Tracely Service stopped';
  return (
    <div class="centered">
      <Mark size={28} />
      <h1 class="h1">{title}</h1>
      <p class="muted">{missing ? 'Tracely reads your code through a small local service.' : h.message}</p>
      {h.code !== 'HOST_OFFLINE' && INSTALLER_URL && (
        <a class="btn btn-primary" href={INSTALLER_URL} target="_blank" rel="noopener noreferrer">Download Tracely Service for macOS</a>
      )}
      {h.code !== 'HOST_OFFLINE' && (
        <>
          <p class="small muted" style={{ margin: 0 }}>{INSTALLER_URL ? 'Or, from the Tracely source folder, run:' : 'From the Tracely folder, run:'}</p>
          <CommandBlock command={INSTALL_COMMAND} />
        </>
      )}
      {h.code === 'HOST_OFFLINE' && (
        // Chrome starts the service on its own, so a retry usually fixes it; a broken install is the next suspect.
        <details class="small" style={{ width: '100%' }}>
          <summary class="muted">Still stopped? Reinstall it</summary>
          <p class="small muted" style={{ margin: '6px 0' }}>From the Tracely folder, run:</p>
          <CommandBlock command={INSTALL_COMMAND} />
        </details>
      )}
      <p class="small muted" role="status">
        {h.code === 'VERSION_MISMATCH' ? 'Reload the extension after updating.' : 'Trying again every few seconds.'}
      </p>
      <button class="btn" onClick={onRetry}>Retry now</button>
    </div>
  );
}
