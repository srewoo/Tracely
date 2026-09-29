import {
  EnvelopeSchema, ErrorPayloadSchema, NATIVE_HOST, TracelyError, type Envelope, type ErrorCode,
} from '@tracely/shared';
import { decodeBase64Utf8 } from '../lib/base64';

export interface NativePort {
  postMessage(message: unknown): void;
  readonly onMessage: { addListener(cb: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(cb: () => void): void };
}

export interface NativeApi {
  connectNative(host: string): NativePort;
  lastErrorMessage(): string | undefined;
}

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

export class CompanionPort {
  private port: NativePort | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly partials = new Map<string, string[]>();

  constructor(
    private readonly native: NativeApi,
    private readonly onEvent: (env: Envelope) => void,
    private readonly onDisconnect: (code: ErrorCode) => void,
  ) {}

  request(type: string, payload: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
    const port = this.connect();
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new TracelyError('HOST_OFFLINE', 'Tracely Service did not respond in time.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      port.postMessage({ id, type, payload });
    });
  }

  private connect(): NativePort {
    if (this.port) return this.port;
    const port = this.native.connectNative(NATIVE_HOST);
    port.onMessage.addListener((message) => this.receive(message));
    port.onDisconnect.addListener(() => this.disconnected());
    this.port = port;
    return port;
  }

  private disconnected(): void {
    const reason = this.native.lastErrorMessage() ?? '';
    const code: ErrorCode = /not found|forbidden/i.test(reason) ? 'HOST_NOT_INSTALLED' : 'HOST_OFFLINE';
    this.port = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new TracelyError(code));
    }
    this.pending.clear();
    this.partials.clear();
    this.onDisconnect(code);
  }

  private receive(raw: unknown): void {
    const parsed = EnvelopeSchema.safeParse(raw);
    if (!parsed.success) return;
    const env = this.reassemble(parsed.data);
    if (!env) return;
    const isReply = env.type === 'error' || env.type.endsWith('.ok');
    if (!isReply) {
      this.onEvent(env);
      return;
    }
    const pending = this.pending.get(env.id);
    if (!pending) return; // A late reply to a request that already timed out.
    this.pending.delete(env.id);
    clearTimeout(pending.timer);
    if (env.type !== 'error') {
      pending.resolve(env.payload);
      return;
    }
    const error = ErrorPayloadSchema.safeParse(env.payload);
    pending.reject(error.success ? new TracelyError(error.data.code, error.data.message) : new TracelyError('INTERNAL'));
  }

  private reassemble(env: Envelope): Envelope | null {
    if (env.part === undefined || env.parts === undefined) return env;
    const key = `${env.id}:${env.type}`;
    const parts = this.partials.get(key) ?? [];
    parts[env.part] = String(env.payload);
    this.partials.set(key, parts);
    if (parts.filter((p) => p !== undefined).length < env.parts) return null;
    this.partials.delete(key);
    return { id: env.id, type: env.type, payload: JSON.parse(decodeBase64Utf8(parts.join(''))) as unknown };
  }
}
