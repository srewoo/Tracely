import { reportError } from '../actions/errors';
import { selectRepo } from '../actions/repos';
import { activeRepo, connectOpen, repos } from '../state';

const NEW = '__connect__';

export function RepoSelect() {
  const current = activeRepo.value;
  const onChange = (e: Event): void => {
    const select = e.currentTarget as HTMLSelectElement;
    if (select.value === NEW) {
      select.value = current?.repoId ?? '';
      connectOpen.value = true;
      return;
    }
    void selectRepo(select.value).catch(reportError);
  };
  return (
    <select class="repo-select" aria-label="Repository" value={current?.repoId ?? ''} onChange={onChange}>
      {(repos.value ?? []).map((r) => <option key={r.repoId} value={r.repoId}>{r.name}</option>)}
      <option value={NEW}>Connect another…</option>
    </select>
  );
}
