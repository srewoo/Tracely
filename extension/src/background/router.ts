import { RECOVERY, TracelyError, type Envelope, type ErrorPayload } from '@tracely/shared';
import type { EngineId } from '../lib/engine-messages';
import { PanelMessageSchema, type PanelMessage, type PanelResult } from '../lib/panel-messages';
import type { Vault } from './vault';

export interface RouterDeps {
  readonly vault: Vault;
  readonly engine: { send(env?: Envelope): Promise<EngineId> };
}

type EngineMessage = Extract<PanelMessage, { kind: 'engine' }>;

/** Adds the secrets a request names, so the panel itself never holds them. */
async function withSecrets(vault: Vault, msg: EngineMessage): Promise<Record<string, unknown>> {
  const payload: Record<string, unknown> = { ...msg.payload };
  if (msg.tokenId) {
    payload.token = await vault.secret(msg.tokenId);
    if (msg.type === 'repo.connect') payload.tokenId = msg.tokenId;
  }
  if (msg.apiKeyId) {
    // scan.start nests the model ({ name, provider, apiKey }); other requests take apiKey at the top level.
    const apiKey = await vault.secret(msg.apiKeyId);
    const model = payload.model;
    if (typeof model === 'object' && model !== null) payload.model = { ...model, apiKey };
    else payload.apiKey = apiKey;
  }
  const review = payload.reviewModel;
  if (msg.reviewApiKeyId && typeof review === 'object' && review !== null) {
    payload.reviewModel = { ...review, apiKey: await vault.secret(msg.reviewApiKeyId) };
  }
  return payload;
}

async function handle({ vault, engine }: RouterDeps, msg: PanelMessage): Promise<unknown> {
  switch (msg.kind) {
    case 'health': return engine.send();
    case 'vault.status': return vault.status();
    case 'vault.put': return vault.put({ kind: msg.credentialKind, label: msg.label, host: msg.host, secret: msg.secret });
    case 'vault.remove': await vault.remove(msg.id); return {};
    case 'vault.clear': await vault.clear(); return {};
    case 'vault.unlock': await vault.unlock(msg.passphrase); return vault.status();
    case 'vault.lock': await vault.lock(); return vault.status();
    case 'vault.setPassphrase': await vault.setPassphrase(msg.passphrase); return vault.status();
    case 'vault.removePassphrase': await vault.removePassphrase(); return vault.status();
    case 'engine': return engine.send({ id: msg.id, type: msg.type, payload: await withSecrets(vault, msg) });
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
