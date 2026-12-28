import { DEFAULT_BASE_URLS, ProviderRefSchema, parseRemoteUrl, type EngineRequestType, type ProviderRef, type RepoRecord } from '@tracely/shared';
import { folderHandle, parseFolderPath } from '../lib/folders';
import { PanelError } from './panel-error';
import { accessNeeded, activeRepo, repos, runs } from './state';
import { providerRef, type Settings } from './settings-schema';

/** What a request needs Chrome's permission for: sites to connect to, and picked folders to read or change. */
export interface Access {
  readonly origins: readonly string[];
  readonly folders: ReadonlyArray<{ readonly path: string; readonly write: boolean }>;
}

/** Chrome's match pattern for a site. Patterns carry no port: they cover every port. */
export function patternOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? `${u.protocol}//${u.hostname}/*` : null;
  } catch {
    return null;
  }
}

const providerPattern = (ref: ProviderRef): string | null =>
  patternOf(ref.kind === 'anthropic' ? 'https://api.anthropic.com' : ref.baseUrl ?? DEFAULT_BASE_URLS[ref.kind] ?? '');

const gitPattern = (url: unknown): string | null => (typeof url === 'string' ? patternOf(parseRemoteUrl(url)?.url ?? '') : null);

const GIT_API: Readonly<Record<string, string>> = { github: 'https://api.github.com', bitbucket: 'https://api.bitbucket.org' };

const nested = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined);

/** The providers named by a request, wherever they sit in it. */
function providersIn(payload: Record<string, unknown>): Array<string | null> {
  return [payload.provider, nested(payload.model, 'provider'), nested(payload.reviewModel, 'provider')]
    .map((raw) => ProviderRefSchema.safeParse(raw)).flatMap((p) => (p.success ? [providerPattern(p.data)] : []));
}

function repoOf(payload: Record<string, unknown>): RepoRecord | undefined {
  const repoId = payload.repoId ?? runs.value.find((r) => r.runId === payload.runId)?.repoId;
  const known = repos.value?.find((r) => r.repoId === repoId);
  return known ?? (payload.runId === undefined ? undefined : activeRepo.value ?? undefined);
}

const CONTACTS_GIT = new Set<EngineRequestType>(['repo.refresh', 'repo.deepen', 'run.start', 'scan.start', 'scan.estimate']);
const READS_FILES = new Set<EngineRequestType>(['repo.status', 'repo.map', 'run.start', 'scan.start', 'scan.estimate', 'tests.draft', 'fix.draft', 'fix.apply']);

function sites(type: EngineRequestType, payload: Record<string, unknown>, repo: RepoRecord | undefined): Array<string | null> {
  switch (type) {
    case 'repo.connect': return [gitPattern(payload.url)];
    case 'git.check': return [patternOf(GIT_API[String(payload.kind)] ?? `https://${String(payload.host)}`)];
    case 'jira.check':
    case 'jira.create': return [patternOf(`https://${String(payload.site)}`)];
    default: return [
      ...providersIn(payload),
      ...(CONTACTS_GIT.has(type) && repo?.source === 'clone' ? [gitPattern(repo.url)] : []),
      ...(type === 'scan.start' && nested(payload.checks, 'dependencies') === true ? ['https://api.osv.dev/*'] : []),
    ];
  }
}

function foldersFor(type: EngineRequestType, payload: Record<string, unknown>, repo: RepoRecord | undefined): Access['folders'] {
  if (!repo || !READS_FILES.has(type)) return [];
  const write = type === 'fix.apply';
  const linked = write || payload.includeLocalChanges === true;
  const paths = [repo.source === 'folder' ? repo.path : undefined, linked ? repo.localPath : undefined];
  return paths.flatMap((path) => (path && parseFolderPath(path) ? [{ path, write }] : []));
}

export function accessFor(type: EngineRequestType, payload: Record<string, unknown>): Access {
  const repo = repoOf(payload);
  return {
    origins: [...new Set(sites(type, payload, repo).filter((o): o is string => o !== null))],
    folders: foldersFor(type, payload, repo),
  };
}

const modeOf = (write: boolean): 'read' | 'readwrite' => (write ? 'readwrite' : 'read');

async function missing(access: Access): Promise<Access> {
  const origins: string[] = [];
  for (const origin of access.origins) if (!(await chrome.permissions.contains({ origins: [origin] }))) origins.push(origin);
  const folders: Array<Access['folders'][number]> = [];
  for (const folder of access.folders) {
    // A folder Chrome no longer knows can't be asked for; the engine then says it is gone.
    const handle = await folderHandle(folder.path);
    if (handle && (await handle.queryPermission({ mode: modeOf(folder.write) })) !== 'granted') folders.push(folder);
  }
  return { origins, folders };
}

const isEmpty = (a: Access): boolean => a.origins.length === 0 && a.folders.length === 0;

/** Shows Chrome's own prompts. Only works right after a click. True when everything was allowed. */
export async function requestAccess(access: Access): Promise<boolean> {
  if (access.origins.length > 0 && !(await chrome.permissions.request({ origins: [...access.origins] }))) return false;
  for (const { path, write } of access.folders) {
    const handle = await folderHandle(path);
    // A slow answer to an earlier prompt uses up the click; the next click asks for the rest.
    const answer = await handle?.requestPermission({ mode: modeOf(write) }).catch(() => 'prompt' as const);
    if (answer !== 'granted') return false;
  }
  return true;
}

/** Remembers what the access bar should ask for, together with anything already waiting there. */
function askLater(access: Access): void {
  const waiting = accessNeeded.value;
  const folders = [...(waiting?.folders ?? []), ...access.folders];
  accessNeeded.value = {
    origins: [...new Set([...(waiting?.origins ?? []), ...access.origins])],
    folders: folders.filter((f, n) => folders.findIndex((g) => g.path === f.path && g.write === f.write) === n),
  };
}

const hostsText = (origins: readonly string[]): string => origins.map((o) => o.replace(/^https?:\/\//, '').replace(/\/\*$/, '')).join(', ');

export function accessText({ origins, folders }: Access): string {
  const names = [...new Set(folders.map((f) => f.path.split('/').at(-1) ?? ''))].join(', ');
  return [
    ...(origins.length > 0 ? [`connect to ${hostsText(origins)}`] : []),
    ...(folders.length > 0 ? [`${folders.some((f) => f.write) ? 'change files in' : 'read'} the folder ${names}`] : []),
  ].join(' and ');
}

/**
 * Makes sure Chrome allows what a request needs: asks when this follows a click, and otherwise fails and
 * leaves the question in the access bar.
 */
export async function ensureAccess(type: EngineRequestType, payload: Record<string, unknown>): Promise<void> {
  const needed = accessFor(type, payload);
  if (isEmpty(needed)) return;
  const lacking = await missing(needed);
  if (isEmpty(lacking)) return;
  if (navigator.userActivation?.isActive) {
    if (await requestAccess(lacking)) {
      const waiting = accessNeeded.value ? await missing(accessNeeded.value) : null;
      accessNeeded.value = waiting && !isEmpty(waiting) ? waiting : null;
      return;
    }
  } else {
    askLater(lacking);
  }
  throw new PanelError(lacking.origins.length > 0 ? 'HOST_ACCESS' : 'FOLDER_ACCESS', `Chrome needs your permission to let Tracely ${accessText(lacking)}.`);
}

/** Sites the engine still has a use for, so turning off a browser-context option doesn't cut them off. */
export function sitesInUse(s: Settings): string[] {
  const git = (repos.value ?? []).filter((r) => r.source === 'clone').map((r) => gitPattern(r.url));
  const jira = s.jira.credentialId && s.jira.site ? patternOf(`https://${s.jira.site}`) : null;
  return [...git, jira, providerPattern(providerRef('ollama', s)), providerPattern(providerRef('compatible', s))].filter((o): o is string => o !== null);
}
