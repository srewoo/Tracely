import { isLocalProvider, type RepoRecord, type RepoStatus } from '@tracely/shared';
import { sha7 } from '../format';
import { providerRef } from '../settings-schema';
import { activeRepo, repoStatus, settings, settingsPage } from '../state';
import { CloudGlyph, GearGlyph, LockGlyph, Mark } from './icons';
import { RepoSelect } from './RepoSelect';
import { Tabs } from './Tabs';

export function sourceLabel(repo: RepoRecord, status: RepoStatus | null): string {
  if (repo.source === 'folder') return 'local folder';
  if (!status) return 'checking…';
  if (!status.cloned) return 'not cloned yet';
  if (status.fresh === null) return 'clone';
  return status.fresh ? 'clone fresh' : 'clone stale';
}

function ModelChip() {
  const choice = settings.value.defaultModel;
  if (!choice) return <span class="chip">no model</span>;
  const local = isLocalProvider(providerRef(choice.provider, settings.value));
  return (
    <>
      <span class="chip">{choice.model}</span>
      <span class={`chip${local ? '' : ' chip-remote'}`}>{local ? <LockGlyph /> : <CloudGlyph />} {local ? 'Local' : 'Remote'}</span>
    </>
  );
}

function StatusStrip({ repo, status }: { readonly repo: RepoRecord; readonly status: RepoStatus | null }) {
  return (
    <div class="strip mono" aria-label="Repository status">
      <span class="chip">{status?.ref ?? repo.ref ?? 'HEAD'} · {sha7(status?.sha)}</span>
      <span class={`chip${status?.fresh === false ? ' chip-warn' : ''}`}>{sourceLabel(repo, status)}</span>
      <ModelChip />
    </div>
  );
}

export function Header() {
  const repo = activeRepo.value;
  return (
    <div class="top">
      <header class="hdr">
        <div class="hdr-row">
          <Mark />
          {repo ? <RepoSelect /> : <span class="wordmark">Tracely</span>}
          <span class="spacer" />
          <button class="icon-btn" aria-label="Settings" title="Settings" onClick={() => { settingsPage.value = 'home'; }}><GearGlyph /></button>
        </div>
        {repo && <StatusStrip repo={repo} status={repoStatus.value} />}
      </header>
      {repo ? <Tabs /> : <div class="hdr-rule" />}
    </div>
  );
}
