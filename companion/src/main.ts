import type { Envelope } from '@tracely/shared';
import { dispatch, type Emitter } from './host/dispatch';
import { FrameDecoder, encodeFrame, splitEnvelope } from './host/framing';
import { handlers } from './handlers';
import { log } from './log';
import { securePrivateDirs } from './paths';
import { ensureAskpass } from './repo/askpass';
import { markInterruptedRuns, pruneAllRuns } from './store/runs';

function write(env: Envelope): void {
  for (const part of splitEnvelope(env)) process.stdout.write(encodeFrame(part));
}

const emit: Emitter = (type, id, payload) => write({ id, type, payload });

function silenceConsole(): void {
  // stdout is the protocol channel; stray console output would corrupt frames.
  const toLog = (...args: unknown[]): void => log('info', args.map(String).join(' '));
  console.log = toLog;
  console.info = toLog;
  console.warn = toLog;
  console.error = toLog;
}

async function main(): Promise<void> {
  silenceConsole();
  await securePrivateDirs().catch((err: unknown) => log('warn', 'could not restrict the data folder', err));
  await ensureAskpass();
  await markInterruptedRuns();
  await pruneAllRuns().catch((err: unknown) => log('warn', 'could not prune old runs', err));
  const decoder = new FrameDecoder();
  process.stdin.on('data', (chunk: Buffer) => {
    let messages: unknown[];
    try {
      messages = decoder.push(chunk);
    } catch (err) {
      log('error', 'invalid frame from browser', err);
      process.exit(1);
    }
    for (const message of messages) void dispatch(message, handlers, emit).then(write);
  });
  process.stdin.on('end', () => process.exit(0));
}

main().catch((err: unknown) => {
  log('error', 'fatal', err);
  process.exit(1);
});
