import { z } from 'zod';

export const ErrorCodeSchema = z.enum([
  'HOST_NOT_INSTALLED', 'HOST_OFFLINE', 'VERSION_MISMATCH', 'CLONE_AUTH', 'CLONE_NETWORK', 'CLONE_NOT_FOUND', 'DISK', 'BAD_URL',
  'NOT_A_REPO', 'OLLAMA_UNREACHABLE', 'MODEL_MISSING', 'CONTEXT_LIMIT', 'MODEL_OUTPUT_INVALID',
  'NO_CANDIDATE_FILES', 'PROVIDER_AUTH', 'RATE_LIMITED', 'PROVIDER_UNREACHABLE', 'PROVIDER_REJECTED', 'MODEL_REFUSED',
  'REMOTE_NOT_ALLOWED', 'BAD_REQUEST', 'CANCELLED', 'REPO_BUSY', 'VAULT_LOCKED', 'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export interface Recovery {
  readonly message: string;
  readonly action: string;
}

export const RECOVERY: Readonly<Record<ErrorCode, Recovery>> = {
  HOST_NOT_INSTALLED: { message: "Tracely Service isn't installed.", action: 'Run: npm run build && npm run install-host' },
  HOST_OFFLINE: { message: 'Tracely Service stopped.', action: 'Retry' },
  VERSION_MISMATCH: { message: 'The extension and Tracely Service versions are incompatible.', action: 'Rebuild both, run npm run install-host, then reload the extension' },
  CLONE_AUTH: { message: 'The Git host needs a valid access token for this repository.', action: 'Add or replace the token in Settings → Git access' },
  CLONE_NETWORK: { message: "Couldn't reach the Git host.", action: 'Check your connection and retry' },
  CLONE_NOT_FOUND: { message: 'Repository, branch, or tag not found.', action: 'Check the URL, the ref, and what the token can access' },
  DISK: { message: 'Not enough disk space.', action: 'Free up space or use a local folder' },
  BAD_URL: { message: 'Only https://, ssh://, and user@host:path Git URLs are supported.', action: 'Fix the URL' },
  NOT_A_REPO: { message: "That folder isn't a Git repository.", action: 'Pick the repository root' },
  OLLAMA_UNREACHABLE: { message: "Couldn't reach Ollama.", action: 'Run `ollama serve` and check the endpoint in Settings' },
  MODEL_MISSING: { message: "That model isn't installed in Ollama.", action: 'Pick another model or run `ollama pull <model>`' },
  CONTEXT_LIMIT: { message: 'The request is too large for this model.', action: 'Shorten the symptom or pick a model with a larger context' },
  MODEL_OUTPUT_INVALID: { message: "The model's answer couldn't be understood.", action: 'Retry, or try a different model' },
  NO_CANDIDATE_FILES: { message: 'No files matched the symptom.', action: 'Add error text, identifiers, or a route' },
  PROVIDER_AUTH: { message: 'The provider rejected the API key.', action: 'Replace the key in Settings → Models & providers' },
  RATE_LIMITED: { message: 'The provider is rate-limiting requests.', action: 'Wait a moment, or pick another model' },
  PROVIDER_UNREACHABLE: { message: "Couldn't reach the model provider.", action: 'Check your connection and retry' },
  PROVIDER_REJECTED: { message: 'The provider rejected the request.', action: 'Check the model ID and provider settings in Settings → Models & providers' },
  MODEL_REFUSED: { message: 'The model declined to analyze this request.', action: 'Rephrase the symptom, or pick another model' },
  REMOTE_NOT_ALLOWED: { message: 'Sending code to a remote provider needs your confirmation.', action: 'Confirm sending code in the analysis sheet' },
  BAD_REQUEST: { message: 'Tracely received an invalid request.', action: 'Retry' },
  CANCELLED: { message: 'The analysis was cancelled.', action: 'Start a new analysis when you are ready' },
  REPO_BUSY: { message: 'Another analysis is using this repository.', action: 'Wait for it to finish, or cancel it, then retry' },
  VAULT_LOCKED: { message: 'Saved keys and tokens are locked.', action: 'Unlock them with your passphrase' },
  INTERNAL: { message: 'Something went wrong in Tracely.', action: 'Retry. Details are in ~/.tracely/logs' },
};

export class TracelyError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message?: string) {
    super(message ?? RECOVERY[code].message);
    this.name = 'TracelyError';
    this.code = code;
  }
}

export const ErrorPayloadSchema = z.object({ code: ErrorCodeSchema, message: z.string() });
export type ErrorPayload = z.infer<typeof ErrorPayloadSchema>;
