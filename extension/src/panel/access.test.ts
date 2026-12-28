import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { accessFor, accessText, ensureAccess, patternOf, sitesInUse } from './access';
import { DEFAULT_SETTINGS } from './settings-schema';
import { accessNeeded, repos } from './state';

const folder = vi.hoisted(() => ({ queryPermission: vi.fn(), requestPermission: vi.fn() }));
vi.mock('../lib/folders', async (load) => ({ ...(await load<typeof import('../lib/folders')>()), folderHandle: async () => folder }));

const CLONE: RepoRecord = { repoId: 'aaaaaaaaaaaa', source: 'clone', name: 'api', path: '/tracely/clones/a', url: 'https://git.acme.io:8443/acme/api.git', createdAt: '', localPath: '/folders/2/api' };
const FOLDER: RepoRecord = { repoId: 'bbbbbbbbbbbb', source: 'folder', name: 'shop', path: '/folders/1/shop', createdAt: '' };
const contains = vi.fn();
const request = vi.fn();
const clicked = (isActive: boolean): void => { Object.defineProperty(navigator, 'userActivation', { value: { isActive }, configurable: true }); };

beforeEach(() => {
  repos.value = [CLONE, FOLDER];
  accessNeeded.value = null;
  contains.mockReset().mockResolvedValue(false);
  request.mockReset().mockResolvedValue(true);
  folder.queryPermission.mockReset().mockResolvedValue('granted');
  folder.requestPermission.mockReset().mockResolvedValue('granted');
  vi.stubGlobal('chrome', { permissions: { contains, request } });
});
afterEach(() => { vi.unstubAllGlobals(); repos.value = null; });

describe('accessFor', () => {
  it('names exactly the sites a request connects to', () => {
    expect(accessFor('repo.connect', { kind: 'clone', url: 'git@github.com:a/b.git' }).origins).toEqual(['https://github.com/*']);
    expect(accessFor('provider.models', { provider: { kind: 'anthropic' } }).origins).toEqual(['https://api.anthropic.com/*']);
    expect(accessFor('provider.models', { provider: { kind: 'ollama', baseUrl: 'http://10.0.0.5:11434' } }).origins).toEqual(['http://10.0.0.5/*']);
    expect(accessFor('git.check', { kind: 'gitlab', host: 'git.acme.io' }).origins).toEqual(['https://git.acme.io/*']);
    expect(accessFor('git.check', { kind: 'github', host: 'github.com' }).origins).toEqual(['https://api.github.com/*']);
    expect(accessFor('jira.create', { site: 'acme.atlassian.net' }).origins).toEqual(['https://acme.atlassian.net/*']);
    expect(accessFor('scan.start', {
      repoId: CLONE.repoId, checks: { dependencies: true }, model: { name: 'm', provider: { kind: 'openai' } }, reviewModel: { name: 'n', provider: { kind: 'gemini' } },
    }).origins).toEqual(['https://api.openai.com/*', 'https://generativelanguage.googleapis.com/*', 'https://git.acme.io/*', 'https://api.osv.dev/*']);
  });

  it('asks for a folder only when it is read, and to change it only to apply a fix', () => {
    expect(accessFor('repo.status', { repoId: FOLDER.repoId }).folders).toEqual([{ path: FOLDER.path, write: false }]);
    expect(accessFor('runs.list', { repoId: FOLDER.repoId }).folders).toEqual([]);
    expect(accessFor('run.start', { repoId: CLONE.repoId }).folders).toEqual([]);
    expect(accessFor('run.start', { repoId: CLONE.repoId, includeLocalChanges: true }).folders).toEqual([{ path: CLONE.localPath, write: false }]);
  });

  it('does not ask for a repository whose code is already here', () => {
    expect(accessFor('repo.map', { repoId: CLONE.repoId }).origins).toEqual([]);
    expect(patternOf('ftp://x')).toBeNull();
  });
});

describe('ensureAccess', () => {
  const list = { provider: { kind: 'openai' } };

  it('asks Chrome right away after a click', async () => {
    clicked(true);
    await ensureAccess('provider.models', list);
    expect(request).toHaveBeenCalledWith({ origins: ['https://api.openai.com/*'] });
    request.mockResolvedValue(false);
    await expect(ensureAccess('provider.models', list)).rejects.toMatchObject({ code: 'HOST_ACCESS' });
  });

  it('without a click, leaves everything that is missing for the access bar', async () => {
    clicked(false);
    folder.queryPermission.mockResolvedValue('prompt');
    await expect(ensureAccess('provider.models', list)).rejects.toMatchObject({ code: 'HOST_ACCESS' });
    await expect(ensureAccess('repo.status', { repoId: FOLDER.repoId })).rejects.toMatchObject({ code: 'FOLDER_ACCESS' });
    expect(request).not.toHaveBeenCalled();
    expect(accessNeeded.value && accessText(accessNeeded.value)).toBe('connect to api.openai.com and read the folder shop');
  });

  it('asks nothing when access is already there', async () => {
    clicked(false);
    contains.mockResolvedValue(true);
    await ensureAccess('provider.models', list);
    await ensureAccess('repo.status', { repoId: FOLDER.repoId });
    expect(accessNeeded.value).toBeNull();
  });
});

describe('sitesInUse', () => {
  it('covers cloned repositories, a saved Jira site, and a local model', () => {
    const s = { ...DEFAULT_SETTINGS, jira: { ...DEFAULT_SETTINGS.jira, site: 'acme.atlassian.net', credentialId: 'j' } };
    expect(sitesInUse(s)).toEqual(['https://git.acme.io/*', 'https://acme.atlassian.net/*', 'http://127.0.0.1/*']);
  });
});
