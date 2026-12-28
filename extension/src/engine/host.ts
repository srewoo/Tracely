import { EnvelopeSchema, RunFinishedSchema, RunStartedSchema, type Envelope } from '@tracely/shared';
import { ENGINE_STOPPED_EVENT, ToEngineSchema, type EngineId } from '../lib/engine-messages';

export interface WorkerLike {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface HostDeps {
  readonly engineId: string;
  readonly worker: WorkerLike;
  readonly broadcast: (env: Envelope) => void;
  readonly close: () => void;
  readonly idleMs?: number;
}

/** How long an engine with nothing to do stays in memory. */
const IDLE_MS = 5 * 60_000;

/** Passes requests to the engine's worker, and closes the page when it has been idle for a while. */
export class EngineHost {
  private readonly pending = new Set<string>();
  private readonly runs = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: HostDeps) {
    deps.worker.onmessage = ({ data }) => this.fromWorker(data);
    deps.worker.onerror = (event) => {
      console.error('Tracely engine stopped', event.message);
      deps.broadcast({ id: '', type: ENGINE_STOPPED_EVENT, payload: { engineId: deps.engineId } });
      deps.close();
    };
    this.rest();
  }

  /** Answers a message meant for the engine; undefined for anything else. */
  receive(message: unknown): EngineId | undefined {
    const parsed = ToEngineSchema.safeParse(message);
    if (!parsed.success) return undefined;
    const { env } = parsed.data;
    if (env) {
      this.pending.add(env.id);
      this.deps.worker.postMessage(env);
    }
    this.rest();
    return { engineId: this.deps.engineId };
  }

  private fromWorker(data: unknown): void {
    const parsed = EnvelopeSchema.safeParse(data);
    if (!parsed.success) return;
    const env = parsed.data;
    this.pending.delete(env.id);
    const started = /^(run|scan)\.start\.ok$/.test(env.type) ? RunStartedSchema.safeParse(env.payload) : null;
    if (started?.success) this.runs.add(started.data.runId);
    const finished = env.type === 'run.done' || env.type === 'run.error' ? RunFinishedSchema.safeParse(env.payload) : null;
    if (finished?.success) this.runs.delete(finished.data.runId);
    this.deps.broadcast(env);
    this.rest();
  }

  private rest(): void {
    clearTimeout(this.timer);
    if (this.pending.size === 0 && this.runs.size === 0) this.timer = setTimeout(this.deps.close, this.deps.idleMs ?? IDLE_MS);
  }
}
