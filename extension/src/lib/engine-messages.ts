import { z } from 'zod';
import { EnvelopeSchema } from '@tracely/shared';

/** The hidden page that hosts the engine. */
export const ENGINE_PAGE = 'engine.html';

/** From the service worker to the engine page. Without `env` it only asks which engine is running. */
export const ToEngineSchema = z.object({ target: z.literal('engine'), env: EnvelopeSchema.optional() });
export type ToEngine = z.infer<typeof ToEngineSchema>;

/** The engine page's immediate answer. The reply itself follows as an event, however long the work takes. */
export const EngineIdSchema = z.object({ engineId: z.string() });
export type EngineId = z.infer<typeof EngineIdSchema>;

/** Event sent when an engine stops with work in progress. */
export const ENGINE_STOPPED_EVENT = 'engine.stopped';
