import {
  HelloOkSchema, MIN_COMPANION, RECOVERY, TracelyError, VERSION, compareVersions, type ErrorPayload,
} from '@tracely/shared';
import { PanelMessageSchema, type PanelMessage, type PanelResult } from '../lib/panel-messages';
import type { Vault } from './vault';

export interface RouterDeps {
  readonly vault: Vault;
  readonly port: { request(type: string, payload: unknown, timeoutMs?: number): Promise<unknown> };
}

const TIMEOUTS: Readonly<Partial<Record<string, number>>> = {
  'repo.connect': 60_000,
  'repo.map': 600_000,
  'repo.deepen': 600_000,
  'repo.cleanup': 120_000,
  'scan.estimate': 300_000,
  'tests.plan': 30_000,
  'tests.run': 330_000,
  'tests.draft': 300_000,
  'fix.draft': 300_000,
  'fix.apply': 60_000,
  'git.check': 30_000,
  'jira.check': 30_000,
  'jira.create': 45_000,
  'repo.refresh': 600_000,
  'repo.status': 30_000,
  'provider.models': 30_000,
};

type CompanionMessage = Extract<PanelMessage, { kind: 'companion' }>;

async function health(deps: RouterDeps): Promise<{ version: string }> {
  const hello = HelloOkSchema.parse(await deps.port.request('hello', { extVersion: VERSION }));
  if (compareVersions(hello.version, MIN_COMPANION) < 0) {
    throw new TracelyError('VERSION_MISMATCH', `Tracely Service ${hello.version} is older than ${MIN_COMPANION}.`);
  }
  return { version: hello.version };
}

async function companion(deps: RouterDeps, msg: CompanionMessage): Promise<unknown> {
  const payload: Record<string, unknown> = { ...msg.payload };
  if (msg.tokenId) {
    payload.token = await deps.vault.secret(msg.tokenId);
    if (msg.type === 'repo.connect') payload.tokenId = msg.tokenId;
  }
  if (msg.apiKeyId) {
    // scan.start nests the model ({ name, provider, apiKey }); other requests take apiKey at the top level.
    const apiKey = await deps.vault.secret(msg.apiKeyId);
    const model = payload.model;
    if (typeof model === 'object' && model !== null) payload.model = { ...model, apiKey };
    else payload.apiKey = apiKey;
  }
  const review = payload.reviewModel;
  if (msg.reviewApiKeyId && typeof review === 'object' && review !== null) {
    payload.reviewModel = { ...review, apiKey: await deps.vault.secret(msg.reviewApiKeyId) };
  }
  return deps.port.request(msg.type, payload, TIMEOUTS[msg.type]);
}

async function handle(deps: RouterDeps, msg: PanelMessage): Promise<unknown> {
  switch (msg.kind) {
    case 'health': return health(deps);
    case 'vault.status': return deps.vault.status();
    case 'vault.put': return deps.vault.put({ kind: msg.credentialKind, label: msg.label, host: msg.host, secret: msg.secret });
    case 'vault.remove': await deps.vault.remove(msg.id); return {};
    case 'vault.clear': await deps.vault.clear(); return {};
    case 'vault.unlock': await deps.vault.unlock(msg.passphrase); return deps.vault.status();
    case 'vault.lock': await deps.vault.lock(); return deps.vault.status();
    case 'vault.setPassphrase': await deps.vault.setPassphrase(msg.passphrase); return deps.vault.status();
    case 'vault.removePassphrase': await deps.vault.removePassphrase(); return deps.vault.status();
    case 'companion': return companion(deps, msg);
  }
}

function toErrorPayload(err: unknown): ErrorPayload {
  if (err instanceof TracelyError) return { code: err.code, message: err.message };
  console.error('Tracely background error', err);
  return { code: 'INTERNAL', message: RECOVERY.INTERNAL.message };
}

export function createRouter(deps: RouterDeps): (raw: unknown) => Promise<PanelResult> {
  return async (raw) => {
    const msg = PanelMessageSchema.safeParse(raw);
    if (!msg.success) return { ok: false, error: { code: 'BAD_REQUEST', message: RECOVERY.BAD_REQUEST.message } };
    try {
      return { ok: true, data: await handle(deps, msg.data) };
    } catch (err) {
      return { ok: false, error: toErrorPayload(err) };
    }
  };
}
