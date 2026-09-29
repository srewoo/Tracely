import { homedir } from 'node:os';
import { join } from 'node:path';

export function tracelyHome(): string {
  return process.env.TRACELY_HOME ?? join(homedir(), '.tracely');
}

export const paths = {
  clones: (): string => join(tracelyHome(), 'clones'),
  runs: (): string => join(tracelyHome(), 'runs'),
  logs: (): string => join(tracelyHome(), 'logs'),
  repos: (): string => join(tracelyHome(), 'repos.json'),
  askpass: (): string => join(tracelyHome(), 'bin', 'askpass.sh'),
};
