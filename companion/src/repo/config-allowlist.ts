/**
 * The repository settings Tracely accepts. Anything not listed refuses the repository: Git gains
 * settings that run programs over time, so an unknown one is treated as one of them.
 */
export interface ConfigKey {
  /** Text before the first dot, lower-cased. */
  readonly section: string;
  /** Text between the first and last dot, exactly as written. Null when there is none. */
  readonly subsection: string | null;
  /** Text after the last dot, lower-cased. */
  readonly variable: string;
}

/** By position, never by pattern: a subsection may hold any character, dots and line separators included. */
export function parseKey(key: string): ConfigKey {
  const first = key.indexOf('.');
  const last = key.lastIndexOf('.');
  if (first === -1) return { section: key.toLowerCase(), subsection: null, variable: '' };
  return {
    section: key.slice(0, first).toLowerCase(),
    subsection: first === last ? null : key.slice(first + 1, last),
    variable: key.slice(last + 1).toLowerCase(),
  };
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/).filter(Boolean));

// Settings written without a subsection.
const PLAIN: Readonly<Record<string, ReadonlySet<string>>> = {
  core: words(`repositoryformatversion filemode bare logallrefupdates ignorecase precomposeunicode symlinks autocrlf eol safecrlf
    fscache longpaths hidedotfiles protecthfs protectntfs quotepath untrackedcache commitgraph multipackindex sparsecheckout
    sparsecheckoutcone compression loosecompression preloadindex abbrev whitespace trustctime checkstat splitindex
    sharedrepository excludesfile attributesfile hookspath bigfilethreshold ignorestat packedgitlimit packedgitwindowsize
    deltabasecachelimit fsync fsyncmethod notesref warnambiguousrefs`),
  extensions: words('worktreeconfig partialclone objectformat compatobjectformat refstorage preciousobjects noop relativeworktrees'),
  user: words('name email signingkey useconfigonly'),
  author: words('name email'),
  committer: words('name email'),
  remote: words('pushdefault'),
  branch: words('autosetupmerge autosetuprebase sort'),
  checkout: words('defaultremote guess workers'),
  clone: words('defaultremotename filtersubmodules rejectshallow'),
  commit: words('gpgsign verbose cleanup status'),
  tag: words('gpgsign sort forcesignannotated'),
  gc: words(`auto autopacklimit autodetach pruneexpire worktreepruneexpire reflogexpire reflogexpireunreachable aggressivewindow
    aggressivedepth writecommitgraph packrefs cruftpacks bigpackthreshold`),
  pack: words('window depth threads windowmemory packsizelimit usebitmaps writereverseindex compression deltacachesize allowpackreuse usesparse'),
  fetch: words('prune prunetags parallel writecommitgraph recursesubmodules fsckobjects negotiationalgorithm showforcedupdates output'),
  pull: words('rebase ff twohead'),
  push: words('default autosetupremote followtags gpgsign recursesubmodules'),
  init: words('defaultbranch'),
  status: words('showuntrackedfiles submodulesummary relativepaths branch short renames aheadbehind'),
  log: words('date decorate abbrevcommit follow mailmap showsignature'),
  diff: words(`algorithm renames renamelimit noprefix mnemonicprefix context interhunkcontext colormoved colormovedws indentheuristic
    submodule ignoresubmodules tool guitool compactionheuristic statgraphwidth`),
  merge: words('conflictstyle ff log tool guitool renames renamelimit stat autostash'),
  rebase: words('autosquash autostash updaterefs stat abbreviatecommands missingcommitscheck'),
  rerere: words('enabled autoupdate'),
  feature: words('manyfiles experimental'),
  index: words('version threads sparse skiphash'),
  protocol: words('version'),
  maintenance: words('auto strategy'),
  submodule: words('recurse fetchjobs propagatebranches alternatelocation alternateerrorstrategy active'),
  http: words('postbuffer version lowspeedlimit lowspeedtime'),
  credential: words('username usehttppath'),
  lfs: words('repositoryformatversion url pushurl fetchinclude fetchexclude concurrenttransfers locksverify'),
  windows: words('appendatomically'),
};

// Settings written with a subsection (a remote, branch, submodule or URL name).
const NAMED: Readonly<Record<string, ReadonlySet<string>>> = {
  remote: words('url pushurl fetch push promisor partialclonefilter tagopt prune prunetags mirror skipdefaultupdate skipfetchall followremotehead gh-resolved'),
  branch: words('remote merge rebase pushremote description mergeoptions vscode-merge-base github-pr-owner-number gh-merge-base'),
  submodule: words('url active branch ignore path shallow fetchrecursesubmodules update'),
  gc: words('reflogexpire reflogexpireunreachable'),
  maintenance: words('enabled schedule auto'),
  credential: words('username usehttppath'),
  lfs: words('access locksverify'),
};

// Whole sections that are display preferences, or are never run by the Git commands Tracely uses.
const ANY = words('color column advice alias gui gitflow');

const BOOLEAN = /^(true|false|yes|no|on|off|0|1|)$/i;

// The exact lines `git lfs install --local` writes. git-lfs is found on PATH, which has no relative entries.
const LFS_FILTER: Readonly<Record<string, readonly string[]>> = {
  clean: ['git-lfs clean -- %f'],
  smudge: ['git-lfs smudge -- %f', 'git-lfs smudge --skip -- %f'],
  process: ['git-lfs filter-process', 'git-lfs filter-process --skip'],
};

function lfsFilter(subsection: string | null, variable: string, value: string): boolean {
  if (subsection !== 'lfs') return false;
  if (variable === 'required') return BOOLEAN.test(value);
  return Object.hasOwn(LFS_FILTER, variable) && (LFS_FILTER[variable]?.includes(value) ?? false);
}

/** Values that turn an otherwise harmless setting into one that runs a program. */
function harmfulValue({ section, variable }: ConfigKey, value: string): boolean {
  // "name::address" makes git run git-remote-<name>.
  if (section === 'remote' && (variable === 'url' || variable === 'pushurl')) return /^[A-Za-z0-9+.-]+::/.test(value);
  return section === 'submodule' && variable === 'update' && value.startsWith('!');
}

const listed = (table: Readonly<Record<string, ReadonlySet<string>>>, section: string, variable: string): boolean =>
  Object.hasOwn(table, section) && (table[section]?.has(variable) ?? false);

/** Whether a repository may set this. core.worktree is decided by the caller, which knows the checkout. */
export function harmless(key: string, value: string): boolean {
  const parsed = parseKey(key);
  const { section, subsection, variable } = parsed;
  if (section === 'filter') return lfsFilter(subsection, variable, value);
  if (section === 'core' && subsection === null && variable === 'fsmonitor') return BOOLEAN.test(value);
  // git-lfs runs programs named under these two.
  if (section === 'lfs' && /^(extension|customtransfer)(\.|$)/i.test(subsection ?? '')) return false;
  if (ANY.has(section)) return true;
  return listed(subsection === null ? PLAIN : NAMED, section, variable) && !harmfulValue(parsed, value);
}
