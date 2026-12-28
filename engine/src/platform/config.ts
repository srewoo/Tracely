/** Set once at startup by whoever hosts the engine: the extension's worker, a test, or an eval. */
export interface EngineConfig {
  /** Folder that holds Tracely's own data. */
  home: string;
  /** Tests only: lets a provider or Jira point at a stub server. */
  allowBaseOverride: boolean;
  /** Tests only: lets a repository be fetched from http://127.0.0.1. */
  allowLocalGit: boolean;
}

export const config: EngineConfig = { home: '/tracely', allowBaseOverride: false, allowLocalGit: false };
