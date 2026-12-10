import { useEffect, useState } from 'preact/hooks';
import type { ErrorPayload } from '@tracely/shared';
import { GIT_HOST_LABELS } from '../actions/git';
import { reportError } from '../actions/errors';
import { connectRepo } from '../actions/repos';
import { enableDetection } from '../actions/tabs';
import { toErrorPayload } from '../api';
import { gitHostFor, gitTokenFor } from '../settings-schema';
import { activePage, connectPrefill, settings, settingsPage } from '../state';
import { ErrorPanel } from './ErrorPanel';

type Mode = 'url' | 'folder';

/** Shows where the URL came from, offers the open tab's repository after an edit, or turns detection on. */
function TabSuggestion({ url, onUse }: { readonly url: string; readonly onUse: (url: string, ref?: string) => void }) {
  const page = activePage.value;
  if (page && url === page.cloneUrl) {
    return <p class="small muted detected-note" style={{ margin: 0 }}>Detected from the open tab · {page.provider}</p>;
  }
  if (page) {
    return (
      <button type="button" class="btn btn-sm" onClick={() => onUse(page.cloneUrl, page.ref)}>
        Use {page.slug} from the open tab
      </button>
    );
  }
  if (settings.value.detectRepos) return null;
  const detect = async (): Promise<void> => {
    if (!(await enableDetection())) return;
    const found = activePage.peek();
    if (found) onUse(found.cloneUrl, found.ref);
  };
  return <button type="button" class="btn-link" onClick={() => void detect().catch(reportError)}>Detect the repository in the open tab</button>;
}

/**
 * Keeps the URL and branch in step with the repository open in the active tab,
 * until the user types their own URL.
 */
function useTabPrefill(setUrl: (v: string) => void, setGitRef: (v: string) => void): () => void {
  const [edited, setEdited] = useState(false);
  const page = activePage.value;
  useEffect(() => {
    if (edited || !page) return;
    setUrl(page.cloneUrl);
    setGitRef(page.ref ?? '');
  }, [page?.cloneUrl, page?.ref, edited]);
  return () => setEdited(true);
}

function addTokenLabel(url: string): string {
  if (/github\.com/i.test(url)) return 'Add a GitHub token';
  if (/gitlab/i.test(url)) return 'Add a GitLab token';
  return 'Add a GitHub or GitLab token';
}

/** Says which saved token this URL will use, so there's nothing to pick. */
function TokenNote({ url }: { readonly url: string }) {
  if (!url.trim()) return null;
  const host = gitHostFor(url, settings.value);
  if (host && gitTokenFor(url, settings.value)) {
    return <p class="small muted" style={{ margin: 0 }}>Uses your {GIT_HOST_LABELS[host]} token{settings.value.git[host].account ? ` (${settings.value.git[host].account})` : ''}.</p>;
  }
  return (
    <p class="small muted" style={{ margin: 0 }}>
      No token for this host, so only public repositories will work.{' '}
      <button type="button" class="btn-link" onClick={() => { settingsPage.value = 'git'; }}>{addTokenLabel(url)}</button>
    </p>
  );
}

function UrlFields({ url, setUrl, gitRef, setGitRef }: {
  readonly url: string; readonly setUrl: (v: string) => void;
  readonly gitRef: string; readonly setGitRef: (v: string) => void;
}) {
  return (
    <>
      <label class="field"><span>Git URL</span>
        <input class="input mono" placeholder="https://github.com/acme/shop.git" spellcheck={false} autocomplete="off" value={url} onInput={(e) => setUrl(e.currentTarget.value)} />
      </label>
      <label class="field"><span>Branch or tag (optional)</span>
        <input class="input mono" placeholder="default branch" spellcheck={false} value={gitRef} onInput={(e) => setGitRef(e.currentTarget.value)} />
      </label>
      <TokenNote url={url} />
    </>
  );
}

function FolderField({ path, setPath }: { readonly path: string; readonly setPath: (v: string) => void }) {
  return (
    <div class="field">
      <label class="field"><span>Folder path</span>
        <input class="input mono" placeholder="/Users/you/code/shop" spellcheck={false} aria-describedby="folder-hint" value={path} onInput={(e) => setPath(e.currentTarget.value)} />
      </label>
      <span id="folder-hint" class="small muted">Tracely analyzes your files as they are, including uncommitted changes. It never writes to this folder.</span>
    </div>
  );
}

export function RepoConnect({ first = false, onDone, cancellable = true }: {
  readonly first?: boolean; readonly onDone?: () => void;
  /** False where there is nothing to cancel back to, such as the start screen. */
  readonly cancellable?: boolean;
}) {
  const [mode, setMode] = useState<Mode>('url');
  const [url, setUrl] = useState(connectPrefill.peek()?.url ?? '');
  const [gitRef, setGitRef] = useState(connectPrefill.peek()?.ref ?? '');
  const [path, setPath] = useState('');
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { connectPrefill.value = null; }, []);
  const markEdited = useTabPrefill(setUrl, setGitRef);
  const editUrl = (v: string): void => { markEdited(); setUrl(v); };
  const ready = (mode === 'url' ? url.trim() : path.trim()) !== '' && !busy;

  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await connectRepo(mode === 'folder'
        ? { kind: 'folder', path: path.trim() }
        : { kind: 'clone', url: url.trim(), ...(gitRef.trim() ? { ref: gitRef.trim() } : {}) });
      onDone?.();
    } catch (err) {
      setError(toErrorPayload(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="stack">
      {first && (
        <div class="stack" style={{ gap: '4px' }}>
          <h1 class="h1">Connect a repository</h1>
          <p class="muted" style={{ margin: 0 }}>Tracely keeps its own lightweight copy at a fixed commit, so your working copy is never touched.</p>
        </div>
      )}
      <div class="segmented" role="radiogroup" aria-label="Repository source">
        <button type="button" role="radio" aria-checked={mode === 'url'} onClick={() => setMode('url')}>Git URL</button>
        <button type="button" role="radio" aria-checked={mode === 'folder'} onClick={() => setMode('folder')}>Local folder</button>
      </div>
      {mode === 'url' && <TabSuggestion url={url} onUse={(u, r) => { setUrl(u); setGitRef(r ?? ''); }} />}
      <form class="stack" onSubmit={(e) => void submit(e)}>
        {mode === 'url' ? <UrlFields url={url} setUrl={editUrl} gitRef={gitRef} setGitRef={setGitRef} /> : <FolderField path={path} setPath={setPath} />}
        {error && <ErrorPanel error={error} />}
        {error?.code === 'CLONE_AUTH' && (
          <button type="button" class="btn btn-sm" onClick={() => { settingsPage.value = 'git'; }}>{addTokenLabel(url)}</button>
        )}
        <div class="row">
          <button class="btn btn-primary" type="submit" disabled={!ready}>{busy ? 'Connecting…' : 'Connect'}</button>
          {onDone && !first && cancellable && <button type="button" class="btn" onClick={onDone}>Cancel</button>}
        </div>
      </form>
    </div>
  );
}
