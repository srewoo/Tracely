import { useEffect, useState } from 'preact/hooks';
import { RepoStatusSchema, type RepoRecord } from '@tracely/shared';
import { reportError } from '../../actions/errors';
import { deleteRepo } from '../../actions/repos';
import { companion } from '../../api';
import { CleanupClones } from '../../components/CleanupClones';
import { Section } from '../../components/Section';
import { formatBytes } from '../../format';
import { connectOpen, repos } from '../../state';

type Sizes = Readonly<Record<string, number | null>>;

/** Size on disk of each managed clone; null while unknown or not cloned yet. */
function useCloneSizes(list: readonly RepoRecord[]): Sizes {
  const [sizes, setSizes] = useState<Sizes>({});
  const clones = list.filter((r) => r.source === 'clone').map((r) => r.repoId).join(',');
  useEffect(() => {
    let live = true;
    for (const repoId of clones.split(',').filter(Boolean)) {
      companion('repo.status', { repoId }, RepoStatusSchema)
        .then((s) => { if (live) setSizes((prev) => ({ ...prev, [repoId]: s.cloned ? s.sizeBytes : null })); })
        .catch(() => undefined); // Size is informational; a failed lookup just shows no size.
    }
    return () => { live = false; };
  }, [clones]);
  return sizes;
}

function RepoRow({ repo, size }: { readonly repo: RepoRecord; readonly size: number | null | undefined }) {
  const [confirming, setConfirming] = useState(false);
  const isClone = repo.source === 'clone';
  const sizeText = typeof size === 'number' ? formatBytes(size) : isClone ? 'not cloned yet' : 'your folder';
  const question = isClone
    ? `Delete Tracely's copy of ${repo.name}${typeof size === 'number' ? ` (${formatBytes(size)})` : ''} and its connection?`
    : `Disconnect ${repo.name}? Your folder stays exactly as it is.`;
  return (
    <li class="list-row" style={{ flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div>{repo.name} <span class="small muted">· {sizeText}</span></div>
        <div class="small muted mono truncate" title={repo.url ?? repo.path}>{repo.url ?? repo.path}</div>
      </div>
      {confirming ? (
        <div class="confirm" style={{ width: '100%' }}>
          <p style={{ margin: 0 }}>{question}</p>
          <div class="row">
            <button class="btn btn-danger btn-sm" onClick={() => void deleteRepo(repo.repoId).catch(reportError)}>{isClone ? 'Delete clone' : 'Disconnect'}</button>
            <button class="btn btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button class="btn btn-ghost btn-sm" onClick={() => setConfirming(true)}>{isClone ? 'Delete' : 'Disconnect'}</button>
      )}
    </li>
  );
}

function DeleteAllClones({ clones, sizes }: { readonly clones: readonly RepoRecord[]; readonly sizes: Sizes }) {
  const [confirming, setConfirming] = useState(false);
  const total = clones.reduce((sum, r) => sum + (sizes[r.repoId] ?? 0), 0);
  const run = async (): Promise<void> => {
    for (const repo of clones) await deleteRepo(repo.repoId);
    setConfirming(false);
  };
  if (clones.length < 2) return null;
  if (!confirming) return <button class="btn btn-ghost btn-sm" onClick={() => setConfirming(true)}>Delete all clones</button>;
  return (
    <div class="confirm">
      <p style={{ margin: 0 }}>Delete all {clones.length} managed clones{total > 0 ? ` (${formatBytes(total)})` : ''}? Local folders are kept.</p>
      <div class="row">
        <button class="btn btn-danger btn-sm" onClick={() => void run().catch(reportError)}>Delete {clones.length} clones</button>
        <button class="btn btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
      </div>
    </div>
  );
}

export function RepositoriesSection() {
  const list = repos.value ?? [];
  const sizes = useCloneSizes(list);
  const clones = list.filter((r) => r.source === 'clone');
  return (
    <Section title="Repositories" hint="Deleting a managed clone removes Tracely's copy and frees the disk space. Your own folders are never modified.">
      {list.length === 0 ? <p class="muted">No repositories connected.</p> : (
        <ul class="plain-list">{list.map((r) => <RepoRow key={r.repoId} repo={r} size={sizes[r.repoId]} />)}</ul>
      )}
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <button class="btn btn-sm" onClick={() => { connectOpen.value = true; }}>Connect a repository</button>
        <span class="spacer" />
        <DeleteAllClones clones={clones} sizes={sizes} />
      </div>
      <CleanupClones />
    </Section>
  );
}
