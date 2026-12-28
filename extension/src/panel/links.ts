import type { RepoRecord } from '@tracely/shared';
import { editorAction, editorLink } from './editor';
import { remoteOf, sourceLinker } from './markdown';
import type { Settings } from './settings-schema';

/** A link to a line of code: in the user's editor when Tracely knows where the files are, or on the Git host. */
export interface FileLink {
  readonly href: string;
  readonly label: string;
  readonly web: boolean;
}

export type LinkFor = (file: string, line: number) => FileLink | undefined;

const HOST_LABEL = { github: 'View on GitHub', gitlab: 'View on GitLab', bitbucket: 'View on Bitbucket' } as const;

/**
 * Chrome never tells an extension where a picked folder is on disk, so editor links need the path the user
 * typed under Manage. JetBrains finds a project by its folder name alone.
 */
export function fileLinks(repo: RepoRecord | undefined, sha: string | undefined, s: Settings): LinkFor {
  if (!repo) return () => undefined;
  const disk = s.diskPaths[repo.repoId] ?? (s.editor === 'jetbrains' && repo.source === 'folder' ? repo.path : undefined);
  if (disk) return (file, line) => ({ href: editorLink(s.editor, disk, file, line), label: editorAction(s.editor), web: false });
  const remote = remoteOf(repo, s.git.gitlab.host);
  const source = sourceLinker(remote, sha);
  return (file, line) => {
    const href = source(file, line);
    return href && remote ? { href, label: HOST_LABEL[remote.kind], web: true } : undefined;
  };
}

/** Attributes for an `<a>`: a web page opens in a tab, an editor link hands over to the editor. */
export const linkProps = (link: FileLink | undefined): { href?: string; target?: string; rel?: string } =>
  (link ? { href: link.href, ...(link.web ? { target: '_blank', rel: 'noopener noreferrer' } : {}) } : {});

/** What to call a picked folder: its name, since Tracely's own path for it means nothing to the user. */
export const folderName = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;
