import { isLocalProvider, type RepoRecord, type RepoStatus } from '@tracely/shared';
import { sha7 } from '../format';
import { providerRef } from '../settings-schema';
import { activeRepo, homeOpen, repos, repoStatus, settings, settingsPage, sheetOpen } from '../state';
import { CloudGlyph, GearGlyph, Mark } from './icons';
import { RepoSelect } from './RepoSelect';
import { Tabs } from './Tabs';

export function sourceLabel(repo: RepoRecord, status: RepoStatus | null): string {
  if (repo.source === 'folder') return 'local folder';
  if (!status) return 'checking…';
  if (!status.cloned) return 'not cloned yet';
  if (status.fresh === null) return 'clone';
  return status.fresh ? 'clone fresh' : 'clone stale';
}

/** Only worth header space when code would leave this machine; "Local" is the quiet default. */
function RemoteChip() {
  const choice = settings.value.defaultModel;
  if (!choice || isLocalProvider(providerRef(choice.provider, settings.value), choice.model)) return null;
  return <span class="chip chip-remote" title={`Default model ${choice.model} runs off this machine`}><CloudGlyph /> Remote</span>;
}

/** Branch and commit in one chip; it turns to a warning when the managed clone is behind its remote. */
function RefChip({ repo, status }: { readonly repo: RepoRecord; readonly status: RepoStatus | null }) {
  const stale = status?.fresh === false;
  const ref = `${status?.ref ?? repo.ref ?? 'HEAD'} · ${sha7(status?.sha)}`;
  return <span class={`chip mono hdr-chip${stale ? ' chip-warn' : ''}`} title={`${ref} (${sourceLabel(repo, status)})`} aria-label={`Repository status: ${ref}, ${sourceLabel(repo, status)}`}>{ref}</span>;
}

function goHome(): void {
  sheetOpen.value = false;
  homeOpen.value = true;
}

export function Header() {
  // On the start screen no repository is open, so the header shows only the product name.
  const repo = homeOpen.value ? null : activeRepo.value;
  const hasRepos = (repos.value?.length ?? 0) > 0;
  return (
    <>
      <header class="hdr">
        <div class="hdr-row">
          {/* The logo is the home button, as on most products; with no repositories the start screen is already showing. */}
          {hasRepos && !homeOpen.value
            ? <button class="home-btn" aria-label="Home" title="Home" onClick={goHome}><Mark /></button>
            : <Mark />}
          {repo ? <RepoSelect /> : <span class="wordmark">Tracely</span>}
          <span class="spacer" />
          {repo && <RefChip repo={repo} status={repoStatus.value} />}
          <RemoteChip />
          <button class="icon-btn" aria-label="Settings" title="Settings" onClick={() => { settingsPage.value = 'home'; }}><GearGlyph /></button>
        </div>
      </header>
      {/* Only the tabs stay pinned while scrolling; the header row scrolls away to give results the room. */}
      {repo ? <Tabs /> : <div class="hdr-rule" />}
    </>
  );
}
