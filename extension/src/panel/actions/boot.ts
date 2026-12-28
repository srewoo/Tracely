import { checkHealth } from './health';
import { checkAllProviders } from './providers';
import { loadSettings } from './settings';
import { accessNeeded, settings } from '../state';
import { reportError } from './errors';
import { cleanUpClones, loadRepos, refreshStatus } from './repos';
import { loadMap } from './map';
import { loadRuns } from './runs';
import { refreshVault } from './vault';

export async function bootstrap(): Promise<void> {
  accessNeeded.value = null;
  if (!(await checkHealth())) return;
  await Promise.all([refreshVault(), loadRepos(), loadSettings()]);
  await Promise.all([refreshStatus(), loadRuns(), checkAllProviders()]);
  void loadMap();
  if (settings.value.autoCleanup) void cleanUpClones(30).catch(reportError);
}
