import { TracelyError, type Envelope } from '@tracely/shared';
import { ENGINE_PAGE, EngineIdSchema, type EngineId, type ToEngine } from '../lib/engine-messages';

/** The parts of Chrome this needs, so tests can stand in for them. */
export interface EngineApi {
  readonly hasPage: () => Promise<boolean>;
  readonly createPage: () => Promise<void>;
  readonly installRules: () => Promise<void>;
  readonly send: (message: ToEngine) => Promise<unknown>;
}

export const chromeEngineApi = (installRules: () => Promise<void>): EngineApi => ({
  hasPage: () => chrome.offscreen.hasDocument(),
  createPage: () => chrome.offscreen.createDocument({
    url: ENGINE_PAGE,
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification: 'Analyzes repositories in a background thread.',
  }),
  installRules,
  send: (message) => chrome.runtime.sendMessage(message),
});

/**
 * Starts the engine page when needed and hands it requests. Chrome stops this service worker whenever it
 * likes, so nothing here waits for the work: the engine page sends the reply straight to the panel.
 */
export class EngineBridge {
  private starting: Promise<void> | null = null;
  private rules: Promise<void> | null = null;

  constructor(private readonly api: EngineApi) {}

  /** Hands over a request, or only asks which engine is running. */
  async send(env?: Envelope): Promise<EngineId> {
    // The page may close itself for being idle just as we send: start it again once.
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.ensure();
      const answer = EngineIdSchema.safeParse(await this.api.send({ target: 'engine', ...(env ? { env } : {}) }).catch(() => null));
      if (answer.success) return answer.data;
    }
    throw new TracelyError('ENGINE_STOPPED', "Tracely's analysis engine didn't start.");
  }

  private async ensure(): Promise<void> {
    this.rules ??= this.api.installRules();
    try {
      await this.rules;
    } catch (err) {
      this.rules = null;
      throw err;
    }
    this.starting ??= this.start();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async start(): Promise<void> {
    if (!(await this.api.hasPage())) await this.api.createPage();
  }
}
