type Rule = chrome.declarativeNetRequest.Rule;

/**
 * Makes Tracely's own requests look like the plain API calls they are. Chrome adds an `Origin` header that
 * Ollama, Jira and Anthropic treat as a website calling them, and refuse. Only requests this extension
 * starts are touched, never the user's browsing.
 */
export function networkRules(extensionId: string): Rule[] {
  const own = { initiatorDomains: [extensionId], resourceTypes: ['xmlhttprequest', 'other'] as Rule['condition']['resourceTypes'] };
  const agent = (value: string): Rule['action'] => ({
    type: 'modifyHeaders' as Rule['action']['type'],
    requestHeaders: [
      { header: 'origin', operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation },
      { header: 'user-agent', operation: 'set' as chrome.declarativeNetRequest.HeaderOperation, value },
    ],
  });
  return [
    { id: 1, priority: 1, action: agent('Tracely'), condition: own },
    // Some Git hosts only speak the Git protocol to clients that say they are Git.
    { id: 2, priority: 2, action: agent('git/2.40 (Tracely)'), condition: { ...own, regexFilter: '/(info/refs\\?service=git-upload-pack|git-upload-pack$)' } },
  ];
}

export async function installNetworkRules(): Promise<void> {
  const addRules = networkRules(chrome.runtime.id);
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: addRules.map((r) => r.id), addRules });
}
