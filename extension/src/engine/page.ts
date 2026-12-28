import type { Envelope } from '@tracely/shared';
import { EngineHost } from './host';

/** The hidden page. Workers have no extension APIs, so this passes messages between the two. */
function broadcast(env: Envelope): void {
  // The panel may be closed. A missing receiver is expected, not an error.
  chrome.runtime.sendMessage({ kind: 'event', env }).catch(() => undefined);
}

const host = new EngineHost({
  engineId: crypto.randomUUID(),
  worker: new Worker('/worker.js', { type: 'module' }),
  broadcast,
  close: () => window.close(),
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const answer = host.receive(message);
  if (answer) sendResponse(answer);
  return false;
});
