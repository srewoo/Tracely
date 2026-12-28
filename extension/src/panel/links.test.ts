import { describe, expect, it } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { fileLinks, folderName, linkProps } from './links';
import { DEFAULT_SETTINGS } from './settings-schema';

const CLONE: RepoRecord = { repoId: 'aaaaaaaaaaaa', source: 'clone', name: 'web', path: '/tracely/clones/a', url: 'https://github.com/acme/web.git', createdAt: '' };
const FOLDER: RepoRecord = { repoId: 'bbbbbbbbbbbb', source: 'folder', name: 'shop', path: '/folders/1/shop', createdAt: '' };

describe('fileLinks', () => {
  it('opens a cloned repository on its Git host at the analyzed commit', () => {
    const link = fileLinks(CLONE, 'abc123', DEFAULT_SETTINGS)('src/a.ts', 7);
    expect(link).toEqual({ href: 'https://github.com/acme/web/blob/abc123/src/a.ts#L7', label: 'View on GitHub', web: true });
    expect(linkProps(link)).toMatchObject({ target: '_blank' });
  });

  it('opens the editor once the user says where the repository is', () => {
    const s = { ...DEFAULT_SETTINGS, diskPaths: { [CLONE.repoId]: '/Users/me/web', [FOLDER.repoId]: 'C:\\code\\shop' } };
    expect(fileLinks(CLONE, 'abc', s)('a.ts', 1)).toEqual({ href: 'vscode://file/Users/me/web/a.ts:1', label: 'Open in editor', web: false });
    expect(fileLinks(FOLDER, 'abc', s)('a.ts', 1)?.href).toBe('vscode://file/C:/code/shop/a.ts:1');
  });

  it('gives no dead link for a folder whose place on disk is unknown, except in JetBrains, which goes by name', () => {
    expect(fileLinks(FOLDER, 'abc', DEFAULT_SETTINGS)('a.ts', 1)).toBeUndefined();
    expect(linkProps(undefined)).toEqual({});
    expect(fileLinks(FOLDER, 'abc', { ...DEFAULT_SETTINGS, editor: 'jetbrains' })('a.ts', 1)?.href).toContain('project=shop&path=a.ts:1');
    expect(folderName(FOLDER.path)).toBe('shop');
  });
});
