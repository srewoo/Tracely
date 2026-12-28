import { config } from './platform/config';
import { join } from './platform/path';

export const tracelyHome = (): string => config.home;

export const paths = {
  clones: (): string => join(tracelyHome(), 'clones'),
  runs: (): string => join(tracelyHome(), 'runs'),
  repos: (): string => join(tracelyHome(), 'repos.json'),
};
