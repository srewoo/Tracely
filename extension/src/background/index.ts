import type { Envelope } from '@tracely/shared';
import { PanelEventSchema, type PanelResult } from '../lib/panel-messages';
import { indexedDbKeyStore } from './keystore';
import { CompanionPort } from './port';
import { createRouter } from './router';
import { chromeArea } from './storage';
import { Vault } from './vault';

function broadcast(env: Envelope): void {
  // The panel may be closed. A missing receiver is expected, not an error.
  chrome.runtime.sendMessage({ kind: 'event', env }).catch(() => undefined);
}

// The unlocked data key (passphrase mode) lives in session storage: memory only, extension contexts only.
const vault = new Vault(chromeArea(chrome.storage.local), indexedDbKeyStore(), chromeArea(chrome.storage.session));

const port = new CompanionPort(
  {
    connectNative: (host) => chrome.runtime.connectNative(host),
    lastErrorMessage: () => chrome.runtime.lastError?.message,
  },
  broadcast,
  (code) => broadcast({ id: '', type: 'host.disconnected', payload: { code } }),
);

const route = createRouter({ vault, port });

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err: unknown) => console.error('Tracely: could not set the side panel behavior', err));

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (result: PanelResult) => void) => {
  if (sender.id !== chrome.runtime.id || PanelEventSchema.safeParse(message).success) return false;
  void route(message).then(sendResponse);
  return true;
});
