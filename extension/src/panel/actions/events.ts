import { ENGINE_STOPPED_EVENT } from '../../lib/engine-messages';
import { RunFinishedSchema, RunProgressSchema, type Envelope } from '@tracely/shared';
import { onEvent } from '../api';
import { activeRepo, runs } from '../state';
import { reportError } from './errors';
import { checkHealth } from './health';
import { refreshStatus } from './repos';
import { patchRun, reloadRun } from './runs';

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
    case ENGINE_STOPPED_EVENT:
      void checkHealth();
      return;
    default:
      return;
  }
}

export const subscribeEvents = (): (() => void) => onEvent(handleEvent);
