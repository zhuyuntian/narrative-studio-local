/** 能直接展示给使用者的错误 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: 'conflict' | undefined;
  constructor(status: number, message: string, code?: 'conflict') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}
