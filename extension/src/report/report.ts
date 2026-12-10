import { REPORT_KEY_PREFIX } from '../panel/report-print';

/**
 * Shows a report the panel stored in chrome.storage.session, then opens the print dialog so it can be
 * saved as PDF. The stored copy is removed as soon as it is read. The HTML comes from runToHtml, which
 * escapes all finding text and carries no scripts; parsing it with DOMParser also leaves any script inert.
 */
async function show(): Promise<void> {
  const status = document.getElementById('status');
  const id = location.hash.slice(1);
  const key = `${REPORT_KEY_PREFIX}${id}`;
  const html = /^[\w-]{8,64}$/.test(id) ? (await chrome.storage.session.get(key))[key] : undefined;
  await chrome.storage.session.remove(key);
  if (typeof html !== 'string') {
    if (status) status.textContent = 'This report is no longer available. Export it again from the Tracely panel.';
    return;
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.title = doc.title;
  for (const style of doc.head.querySelectorAll('style')) document.head.append(document.adoptNode(style));
  document.body.replaceWith(document.adoptNode(doc.body));
  requestAnimationFrame(() => window.print());
}

void show();
