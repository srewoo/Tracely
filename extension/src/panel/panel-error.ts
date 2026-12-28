import type { ErrorCode } from '@tracely/shared';

export class PanelError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'PanelError';
    this.code = code;
  }
}
