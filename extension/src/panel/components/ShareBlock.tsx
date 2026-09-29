import { useState } from 'preact/hooks';
import type { Finding, RepoRecord, Run } from '@tracely/shared';
import { postToJira } from '../actions/jira';
import { toErrorPayload } from '../api';
import { findingToMarkdown, remoteOf, sourceLinker } from '../markdown';
import { findingToJira, issueTitle, newIssueUrl } from '../share';
import { settings } from '../state';

const HOST_LABEL = { github: 'GitHub', gitlab: 'GitLab' } as const;

function useCopied(): [string | null, (what: string, text: string) => Promise<void>] {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (what: string, text: string): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  };
  return [copied, copy];
}

function JiraForm({ run, finding, onClose }: { readonly run: Run; readonly finding: Finding; readonly onClose: () => void }) {
  const [project, setProject] = useState(settings.value.jira.projectKey);
  const [type, setType] = useState(settings.value.jira.issueType);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ key: string; url: string } | null>(null);
  const key = project.trim().toUpperCase();
  const valid = /^[A-Z][A-Z0-9_]{0,49}$/.test(key) && type.trim().length > 0;
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setCreated(await postToJira(run, finding, key, type.trim()));
    } catch (err) {
      setError(toErrorPayload(err).message);
    } finally {
      setBusy(false);
    }
  };
  if (created) {
    return <p class="small" role="status">Created <a href={created.url} target="_blank" rel="noopener noreferrer">{created.key}</a> in {settings.value.jira.site}.</p>;
  }
  return (
    <form class="stack" style={{ gap: '8px' }} onSubmit={(e) => void submit(e)}>
      <div class="row">
        <input class="input mono" aria-label="Jira project key" placeholder="PROJ" spellcheck={false} value={project} onInput={(e) => setProject(e.currentTarget.value)} />
        <input class="input" aria-label="Jira issue type" placeholder="Bug" value={type} onInput={(e) => setType(e.currentTarget.value)} />
      </div>
      <p class="small muted" style={{ margin: 0 }}>Creates one issue in {settings.value.jira.site} with this finding's summary, evidence, and cited lines.</p>
      {error && <p class="field-error" role="alert">{error}</p>}
      <div class="row">
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy || !valid}>{busy ? 'Creating…' : 'Create issue'}</button>
        <button class="btn btn-sm" type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** Copy, open a prefilled host issue, or create a Jira issue. Nothing is posted without an explicit click. */
export function ShareBlock({ run, finding, repo }: { readonly run: Run; readonly finding: Finding; readonly repo: RepoRecord | undefined }) {
  const [copied, copy] = useCopied();
  const [jiraOpen, setJiraOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remote = remoteOf(repo, settings.value.git.gitlab.host);
  const link = sourceLinker(remote, run.provenance?.sha);
  const markdown = (): string => findingToMarkdown(finding, run, repo, link);
  const issue = remote && remote.kind !== 'bitbucket' ? newIssueUrl(remote, issueTitle(finding), markdown()) : undefined;
  const jiraReady = Boolean(settings.value.jira.credentialId && settings.value.jira.site);
  const safeCopy = (what: string, text: () => string): void => { void copy(what, text()).catch((err: unknown) => setError(toErrorPayload(err).message)); };
  return (
    <section class="block">
      <h3>Share</h3>
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <button class="btn btn-sm" onClick={() => safeCopy('md', markdown)}>{copied === 'md' ? 'Copied' : 'Copy as Markdown'}</button>
        <button class="btn btn-sm" onClick={() => safeCopy('jira', () => findingToJira(finding, run, repo, link))}>{copied === 'jira' ? 'Copied' : 'Copy for Jira'}</button>
        {issue && remote && remote.kind !== 'bitbucket' && (
          <a class="btn btn-sm" href={issue} target="_blank" rel="noopener noreferrer">Open {HOST_LABEL[remote.kind]} issue…</a>
        )}
        {jiraReady && !jiraOpen && <button class="btn btn-sm" onClick={() => setJiraOpen(true)}>Create Jira issue…</button>}
      </div>
      {issue && <p class="small muted" style={{ margin: 0 }}>The issue opens prefilled on the host. Review it there before you submit.</p>}
      {error && <p class="field-error" role="alert">{error}</p>}
      {jiraOpen && <JiraForm run={run} finding={finding} onClose={() => setJiraOpen(false)} />}
    </section>
  );
}
