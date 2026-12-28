import { config } from '../platform/config';
import { z } from 'zod';
import { TracelyError } from '@tracely/shared';
import { HttpStatusError, requestJson } from '../providers/http';

export interface JiraAuth {
  /** Host only, e.g. acme.atlassian.net. */
  readonly site: string;
  /** Jira Cloud signs in with email + API token; without an email the token is sent as a Data Center PAT. */
  readonly email?: string | undefined;
  readonly token: string;
  /** Test-only API override, honoured when config.allowBaseOverride is set. */
  readonly apiBase?: string | undefined;
}

export interface JiraIssue {
  readonly projectKey: string;
  readonly issueType: string;
  readonly summary: string;
  /** Jira wiki markup (REST API v2). */
  readonly description: string;
}

const Myself = z.object({ displayName: z.string().optional(), emailAddress: z.string().optional(), name: z.string().optional() });
const Created = z.object({ key: z.string() });
const JiraErrors = z.object({ errorMessages: z.array(z.string()).optional(), errors: z.record(z.string(), z.string()).optional() });

function base(auth: JiraAuth): string {
  if (config.allowBaseOverride && auth.apiBase) return auth.apiBase;
  return `https://${auth.site}`;
}

const base64 = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

function headers(auth: JiraAuth): Record<string, string> {
  const authorization = auth.email
    ? `Basic ${base64(`${auth.email}:${auth.token}`)}`
    : `Bearer ${auth.token}`;
  return { authorization, accept: 'application/json', 'user-agent': 'Tracely' };
}

/** Jira's own field errors (e.g. "issuetype: Specify a valid issue type") are safe and useful to show. */
function jiraError(err: unknown): unknown {
  if (err instanceof TracelyError && err.code === 'PROVIDER_AUTH') return new TracelyError('BAD_REQUEST', 'Jira rejected this token, or it cannot create issues in that project.');
  if (err instanceof TracelyError && err.code === 'PROVIDER_UNREACHABLE') return new TracelyError('BAD_REQUEST', `Couldn't reach Jira: ${err.message}`);
  if (err instanceof HttpStatusError) {
    let parsed: z.infer<typeof JiraErrors> | undefined;
    try { parsed = JiraErrors.safeParse(JSON.parse(err.text)).data; } catch { parsed = undefined; }
    const details = [...(parsed?.errorMessages ?? []), ...Object.entries(parsed?.errors ?? {}).map(([k, v]) => `${k}: ${v}`)].join(' ').slice(0, 400);
    return new TracelyError('BAD_REQUEST', details ? `Jira refused the issue. ${details}` : 'Jira refused the issue.');
  }
  return err;
}

/** Confirms the credentials work by asking Jira who they belong to. The token is never logged or returned. */
export async function checkJira(auth: JiraAuth): Promise<{ account: string }> {
  try {
    const raw = await requestJson(`${base(auth)}/rest/api/2/myself`, { headers: headers(auth), timeoutMs: 15_000 });
    const me = Myself.parse(raw);
    return { account: me.displayName ?? me.emailAddress ?? me.name ?? 'Jira user' };
  } catch (err) {
    throw jiraError(err);
  }
}

/** Creates one issue. Only reached from an explicit "Create issue" click in the panel. */
export async function createJiraIssue(auth: JiraAuth, issue: JiraIssue): Promise<{ key: string; url: string }> {
  const body = {
    fields: {
      project: { key: issue.projectKey },
      issuetype: { name: issue.issueType },
      summary: issue.summary.replace(/\s+/g, ' ').slice(0, 250),
      description: issue.description,
    },
  };
  try {
    const raw = await requestJson(`${base(auth)}/rest/api/2/issue`, { body, headers: headers(auth), timeoutMs: 30_000 });
    const { key } = Created.parse(raw);
    return { key, url: `https://${auth.site}/browse/${encodeURIComponent(key)}` };
  } catch (err) {
    throw jiraError(err);
  }
}
