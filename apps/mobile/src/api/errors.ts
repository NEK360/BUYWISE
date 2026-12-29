export type ApiErrorKind =
  | 'configuration'
  | 'network'
  | 'timeout'
  | 'http'
  | 'backend'
  | 'not_connected'
  | 'aborted'
  | 'validation';

/** Typed API failure. Messages are human-readable Russian; codes stay machine-readable. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly reasonCode?: string;
  readonly retryAfterS: number | null;

  constructor(
    kind: ApiErrorKind,
    message: string,
    opts: { status?: number; code?: string; reasonCode?: string; retryAfterS?: number | null } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = opts.status;
    this.code = opts.code;
    this.reasonCode = opts.reasonCode;
    this.retryAfterS = opts.retryAfterS ?? null;
  }
}

export function notConnectedError(feature: string): ApiError {
  return new ApiError(
    'not_connected',
    `${feature} пока не подключён на сервере. Интерфейс готов, но реальные результаты появятся после серверной интеграции.`,
    { code: 'backend_not_connected' },
  );
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
