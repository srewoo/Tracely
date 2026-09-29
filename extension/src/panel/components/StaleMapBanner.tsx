import { useEffect } from 'preact/hooks';
import { reportError } from '../actions/errors';
import { loadMap } from '../actions/map';
import { repoMap, repoStatus } from '../state';

/** When files changed since the map was built, re-map automatically and say so. */
export function StaleMapBanner() {
  const stale = repoStatus.value?.mapFresh === false;
  const building = repoMap.value.state === 'building';
  useEffect(() => { if (stale && !building) void loadMap().catch(reportError); }, [stale]);
  if (!stale) return null; // A first build isn't a change; the map card shows its own progress.
  return <div class="detected" role="status"><span class="muted">{building ? 'Code changed · updating the code map…' : 'Code changed since the last map'}</span></div>;
}
