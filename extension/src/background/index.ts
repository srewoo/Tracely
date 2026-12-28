import { ToEngineSchema } from '../lib/engine-messages';
import { PanelEventSchema, type PanelResult } from '../lib/panel-messages';
import { EngineBridge, chromeEngineApi } from './engine';
import { indexedDbKeyStore } from './keystore';
import { installNetworkRules } from './network-rules';
import { createRouter } from './router';
import { chromeArea } from './storage';
import { Vault } from './vault';

// The unlocked data key (passphrase mode) lives in session storage: memory only, extension contexts only.
const vault = new Vault(chromeArea(chrome.storage.local), indexedDbKeyStore(), chromeArea(chrome.storage.session));
const route = createRouter({ vault, engine: new EngineBridge(chromeEngineApi(installNetworkRules)) });

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err: unknown) => console.error('Tracely: could not set the side panel behavior', err));

/** Messages between the engine page and the panel pass by here too. They are not for this worker. */
const isForOthers = (message: unknown): boolean => PanelEventSchema.safeParse(message).success || ToEngineSchema.safeParse(message).success;

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (result: PanelResult) => void) => {
  if (sender.id !== chrome.runtime.id || isForOthers(message)) return false;
  void route(message).then(sendResponse);
  return true;
});
