import { extractIssue, readRecorder } from '../../lib/capture';
import { PanelError } from '../api';
import { activeContext, analysisPrefill, sheetOpen } from '../state';
import { activeTab } from './tabs';

async function tabId(): Promise<number> {
  const tab = await activeTab();
  if (tab?.id === undefined) throw new PanelError('BAD_REQUEST', 'No active tab to read.');
  return tab.id;
}

/** Reads the open issue once, on click, and opens the analysis sheet with everything visible and editable. */
export async function investigateIssue(): Promise<void> {
  const page = activeContext.value;
  if (page?.kind !== 'issue') return;
  const [result] = await chrome.scripting.executeScript({ target: { tabId: await tabId() }, func: extractIssue, args: [page.site] });
  const issue = result?.result;
  if (!issue) throw new PanelError('BAD_REQUEST', "Couldn't read this issue page.");
  analysisPrefill.value = {
    symptom: issue.title,
    context: { steps: issue.body, errorText: issue.stack, source: `${page.site}: ${page.url}` },
  };
  sheetOpen.value = true;
}

/** Reads the recorder's buffer and the route from the local app, on click only. */
export async function traceLocalhost(): Promise<void> {
  const page = activeContext.value;
  if (page?.kind !== 'localhost') return;
  const [result] = await chrome.scripting.executeScript({ target: { tabId: await tabId() }, world: 'MAIN', func: readRecorder });
  const snapshot = result?.result ?? { installed: false, entries: [] };
  analysisPrefill.value = {
    symptom: '',
    context: {
      route: page.route,
      runtime: snapshot.entries.join('\n'),
      source: snapshot.installed ? `Local app: ${page.url}` : `Local app: ${page.url} (reload the page so Tracely can record errors)`,
    },
  };
  sheetOpen.value = true;
}
