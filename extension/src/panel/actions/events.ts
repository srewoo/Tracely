import { z } from 'zod';
import { ErrorCodeSchema, RECOVERY, RunFinishedSchema, RunProgressSchema, type Envelope } from '@tracely/shared';
import { onEvent } from '../api';
import { activeRepo, health, runs } from '../state';
import { reportError } from './errors';
import { refreshStatus } from './repos';
import { patchRun, reloadRun } from './runs';

const DisconnectSchema = z.object({ code: ErrorCodeSchema });

async function finishRun(runId: string): Promise<void> {
  const run = await reloadRun(runId);
  if (run.status === 'done' && activeRepo.value?.source === 'clone') await refreshStatus();
}

export function handleEvent(env: Envelope): void {
  switch (env.type) {
    case 'run.progress': {
      const p = RunProgressSchema.safeParse(env.payload);
      if (p.success) patchRun(p.data.runId, { stage: p.data.stage, filesScanned: p.data.filesScanned });
      return;
    }
    case 'run.done':
    case 'run.error': {
      const p = RunFinishedSchema.safeParse(env.payload);
      if (p.success && runs.value.some((r) => r.runId === p.data.runId)) void finishRun(p.data.runId).catch(reportError);
      return;
    }
    case 'host.disconnected': {
      const p = DisconnectSchema.safeParse(env.payload);
      if (p.success) health.value = { state: 'error', code: p.data.code, message: RECOVERY[p.data.code].message };
      return;
    }
    default:
      return;
  }
}

export const subscribeEvents = (): (() => void) => onEvent(handleEvent);
