export const REPORT_KEY_PREFIX = 'tracely:report:';
/** chrome.storage.session holds 10 MB in total and the vault keeps its key there too; stay well below. */
const MAX_REPORT_BYTES = 6 * 1024 * 1024;

/**
 * Opens the report in a tab and starts printing, where "Save as PDF" is one of the destinations.
 * Returns false when the report is too large to hand over, so the caller can download the HTML instead.
 */
export async function printReport(html: string): Promise<boolean> {
  if (new Blob([html]).size > MAX_REPORT_BYTES) return false;
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ [`${REPORT_KEY_PREFIX}${id}`]: html });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`report.html#${id}`) });
  return true;
}
