import { z } from 'zod';
import { EnvelopeSchema, RECOVERY, TracelyError, type Envelope, type ErrorCode } from '@tracely/shared';
import { log } from '../log';

export type Emitter = (type: string, id: string, payload: unknown) => void;

export interface HandlerDef {
  readonly run: (payload: unknown, emit: Emitter) => Promise<unknown>;
}
export type Handlers = Readonly<Record<string, HandlerDef>>;

function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`).join('; ');
}

export function defineHandler<S extends z.ZodTypeAny>(
  schema: S,
  run: (input: z.infer<S>, emit: Emitter) => Promise<unknown>,
): HandlerDef {
  return {
    run: async (payload, emit) => {
      const parsed = schema.safeParse(payload);
      if (!parsed.success) throw new TracelyError('BAD_REQUEST', describeIssues(parsed.error));
      return run(parsed.data, emit);
    },
  };
}

function errorEnvelope(id: string, code: ErrorCode, message: string): Envelope {
  return { id, type: 'error', payload: { code, message } };
}

export async function dispatch(raw: unknown, handlers: Handlers, emit: Emitter): Promise<Envelope> {
  const env = EnvelopeSchema.safeParse(raw);
  if (!env.success) return errorEnvelope('', 'BAD_REQUEST', 'Malformed envelope');
  const { id, type, payload } = env.data;
  const handler = Object.hasOwn(handlers, type) ? handlers[type] : undefined;
  if (!handler) return errorEnvelope(id, 'BAD_REQUEST', `Unknown message type: ${type}`);
  try {
    return { id, type: `${type}.ok`, payload: await handler.run(payload, emit) };
  } catch (err) {
    if (err instanceof TracelyError) return errorEnvelope(id, err.code, err.message);
    log('error', `handler ${type} failed`, err);
    return errorEnvelope(id, 'INTERNAL', RECOVERY.INTERNAL.message);
  }
}
