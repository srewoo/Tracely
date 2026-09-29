import { normalizeRemote } from '../../lib/git-page';
import { investigateIssue, traceLocalhost } from '../actions/capture';
import { reportError } from '../actions/errors';
import { selectRepo } from '../actions/repos';
import { activeContext, activePage, activeRepo, connectOpen, connectPrefill, repos } from '../state';

function ContextBanner() {
  const page = activeContext.value;
  if (!page) return null;
  if (page.kind === 'issue') {
    return (
      <div class="detected" role="status">
        <span class="truncate"><strong>{page.label}</strong> <span class="muted">is open on {page.site}</span></span>
        <span class="spacer" />
        <button class="btn btn-sm btn-primary" onClick={() => void investigateIssue().catch(reportError)}>Investigate this issue</button>
      </div>
    );
  }
  return (
    <div class="detected" role="status">
      <span class="truncate"><strong>{page.route}</strong> <span class="muted">is open locally</span></span>
      <span class="spacer" />
      <button class="btn btn-sm btn-primary" onClick={() => void traceLocalhost().catch(reportError)}>Trace from this page</button>
    </div>
  );
}

function RepoBanner() {
  const page = activePage.value;
  if (!page) return null;
  const target = normalizeRemote(page.cloneUrl);
  const match = (repos.value ?? []).find((r) => r.url && normalizeRemote(r.url) === target);
  if (match && match.repoId === activeRepo.value?.repoId) return null;
  const connect = (): void => {
    connectPrefill.value = { url: page.cloneUrl, ...(page.ref ? { ref: page.ref } : {}) };
    connectOpen.value = true;
  };
  return (
    <div class="detected" role="status">
      <span class="truncate"><strong>{page.slug}</strong> <span class="muted">is open on {page.provider}</span></span>
      <span class="spacer" />
      {match
        ? <button class="btn btn-sm" onClick={() => void selectRepo(match.repoId).catch(reportError)}>Switch</button>
        : <button class="btn btn-sm btn-primary" onClick={connect}>Connect</button>}
    </div>
  );
}

/** One banner for the active tab: an issue or local app to investigate beats a repository to connect. */
export function DetectedRepoBanner() {
  return activeContext.value ? <ContextBanner /> : <RepoBanner />;
}
